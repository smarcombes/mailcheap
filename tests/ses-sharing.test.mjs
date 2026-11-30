import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { getConfigProblems } from "../lib/config.js";
import { getSesNamePrefix, getSesResourceTags, shouldSubscribeSesWebhook, subscribeSesWebhook } from "../lib/ses-sharing.js";
import { withEnv } from "./helpers/app.mjs";

// An AWS account shared with others: keys scoped by IAM only reach tenants and configuration sets named with
// SES_NAME_PREFIX and what carries SES_RESOURCE_TAGS, and only send through a tenant under that prefix (ExtraOrbital's
// SES resource in AWS keys mode is one). Unset, nothing changes.
const STRONG = { BETTER_AUTH_SECRET: "a".repeat(48), SUPPRESSION_HASH_KEY: "b".repeat(48) };

describe("sharing the AWS account", () => {
	test("the resource's tags are read as key=value pairs, and nothing is set elsewhere", () => {
		assert.deepEqual(getSesResourceTags({ SES_RESOURCE_TAGS: "xo-scope=r1a2b3c4d5e6f, team = acme" }), [
			{ Key: "xo-scope", Value: "r1a2b3c4d5e6f" },
			{ Key: "team", Value: "acme" },
		]);
		assert.deepEqual(getSesResourceTags({}), []);
		assert.throws(() => getSesResourceTags({ SES_RESOURCE_TAGS: "xo-scope" }), /key=value/);
		assert.equal(getSesNamePrefix({ SES_NAME_PREFIX: " xo-r1a2b3c4d5e6f- " }), "xo-r1a2b3c4d5e6f-");
		assert.equal(getSesNamePrefix({}), "");
	});

	test("an account's tenant and configuration set are named under the prefix", async () => {
		const { getTenantName } = await import("../lib/email-provider/ses.js");
		const id = "65f0c0ffee0000000000abcd";
		assert.equal(getTenantName(id), `mc-${id}`);
		await withEnv({ SES_NAME_PREFIX: "xo-r1a2b3c4d5e6f-" }, () => assert.equal(getTenantName(id), `xo-r1a2b3c4d5e6f-mc-${id}`));
		// SES caps tenant names at 64 characters.
		assert.ok(`xo-r1a2b3c4d5e6f-mc-${id}`.length <= 64);
	});

	test("MailCheap's own emails go through the SES resource's send API, never outside a tenant", async () => {
		const platform = await import("../lib/platform-email.js");
		const requests = [];
		const fetch = globalThis.fetch;
		globalThis.fetch = async (input, init = {}) => {
			requests.push({ url: String(input), auth: init.headers.Authorization, body: JSON.parse(init.body) });
			return Response.json({ messageId: "m-1", accepted: 1, suppressed: 0 });
		};
		const env = {
			MAILCHEAP_CLOUD: "",
			RESEND_API_KEY: "",
			EMAIL_FROM: "MailCheap <hello@e.example.com>",
			SES_API_URL: "https://ses.services.extraorbital.dev/",
			SES_API_KEY: "ses_test",
		};
		try {
			await withEnv(env, async () => {
				assert.equal(platform.canSendPlatformEmail(), true);
				await platform.sendPlatformEmail({ to: "ada@example.org", subject: "Hi", text: "Hello" });
			});
		} finally {
			globalThis.fetch = fetch;
		}
		assert.deepEqual(requests, [
			{
				url: "https://ses.services.extraorbital.dev/api/v1/send",
				auth: "Bearer ses_test",
				body: { from: "MailCheap <hello@e.example.com>", to: "ada@example.org", subject: "Hi", text: "Hello" },
			},
		]);
	});

	test("the webhook subscribes itself when asked, by default only with a name prefix, and only at a public https address", async () => {
		assert.equal(shouldSubscribeSesWebhook({}), false);
		assert.equal(shouldSubscribeSesWebhook({ SES_SNS_SUBSCRIBE: "true" }), true);
		assert.equal(shouldSubscribeSesWebhook({ SES_NAME_PREFIX: "xo-r1-" }), true);
		assert.equal(shouldSubscribeSesWebhook({ SES_NAME_PREFIX: "xo-r1-", SES_SNS_SUBSCRIBE: "false" }), false);
		assert.equal(await subscribeSesWebhook({ SES_SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:111122223333:t" }), null);
		await withEnv({ APP_URL: "http://localhost:3000" }, async () => {
			assert.equal(await subscribeSesWebhook({ SES_SNS_SUBSCRIBE: "true", SES_SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:111122223333:t" }), null);
		});
	});

	test("a placeholder of .env.example copied as it is keeps the server from starting; other variables are left alone", () => {
		assert.deepEqual(getConfigProblems(STRONG), []);
		const problems = getConfigProblems({ ...STRONG, ADMIN_EMAILS: "{OWNER_EMAIL}", EMAIL_FROM: "MailCheap <hello@{ENV:SES_FROM_DOMAIN}>" });
		assert.equal(problems.length, 2);
		assert.match(problems[0], /ADMIN_EMAILS still holds \.env\.example's placeholder/);
		const secret = getConfigProblems({ ...STRONG, SUPPRESSION_HASH_KEY: "{GENERATED_BASE64_64}" });
		assert.ok(secret.some((p) => /SUPPRESSION_HASH_KEY still holds/.test(p)));
		// Only the four variables .env.example gives placeholders: anything else may hold braces.
		assert.deepEqual(getConfigProblems({ ...STRONG, APP_URL: "http://localhost:3000", SOME_TEMPLATE: "{URL}/x" }), []);
	});
});
