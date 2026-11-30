// ExtraOrbital (extraorbital.dev) runs MailCheap on resources of its own: MongoDB, Redis (Upstash's REST API) and an
// Amazon SES resource in AWS keys mode. Those SES keys reach only what carries the resource's tags (tenants,
// identities, configuration sets) and, for tenants and configuration sets, names under its prefix; a send has to go
// through a tenant under that prefix, so MailCheap's own emails go through the resource's send API instead. Elsewhere
// none of these variables is set, and nothing here changes anything.
import { getAppUrl } from "./config.js";

// SES_NAME_PREFIX: put before every tenant and configuration set name, e.g. "xo-r1a2b3c4d5e6f-".
export function getSesNamePrefix(env = process.env) {
	return String(env.SES_NAME_PREFIX ?? "").trim();
}

// SES_RESOURCE_TAGS: "key=value,key2=value2", on every tenant, identity and configuration set MailCheap creates.
export function getSesResourceTags(env = process.env) {
	return String(env.SES_RESOURCE_TAGS ?? "")
		.split(",")
		.map((pair) => pair.trim())
		.filter(Boolean)
		.map((pair) => {
			const at = pair.indexOf("=");
			if (at < 1) throw new Error(`SES_RESOURCE_TAGS has "${pair}": each tag is key=value`);
			return { Key: pair.slice(0, at).trim(), Value: pair.slice(at + 1).trim() };
		});
}

// The SES resource's own send API, for MailCheap's own emails (sign-in codes, alerts), from a domain it verified.
export function getExtraOrbitalSendApi(env = process.env) {
	const url = String(env.SES_API_URL ?? "").trim().replace(/\/+$/, "");
	const key = String(env.SES_API_KEY ?? "").trim();
	return url && key ? { url, key } : null;
}

export async function sendWithExtraOrbital({ from, to, subject, text, html, headers, replyTo }) {
	const api = getExtraOrbitalSendApi();
	if (!api) throw new Error("SES_API_URL and SES_API_KEY are not set");
	const response = await fetch(`${api.url}/api/v1/send`, {
		method: "POST",
		headers: { Authorization: `Bearer ${api.key}`, "Content-Type": "application/json" },
		body: JSON.stringify({ from, to, subject, text, ...(html && { html }), ...(replyTo && { replyTo }), ...(headers && { headers }) }),
		signal: AbortSignal.timeout(10_000),
	});
	if (!response.ok) throw new Error(`ExtraOrbital's SES answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
	return response.json();
}

// The resource's SNS topic is MailCheap's own: it subscribes /api/webhooks/ses to it, which confirms the subscription
// (lib/sns-webhook.js). Subscribing again with the same endpoint is a no-op at SNS, so every server start can ask.
export async function subscribeSesWebhook(env = process.env) {
	const topicArn = String(env.SES_SNS_TOPIC_ARN ?? "").trim();
	if (!getSesNamePrefix(env) || !topicArn) return null;
	const endpoint = `${getAppUrl()}/api/webhooks/ses`;
	if (!endpoint.startsWith("https://")) return null;
	const region = topicArn.split(":")[3] || env.SES_REGION || "us-east-1";
	const { SNSClient, SubscribeCommand } = await import("@aws-sdk/client-sns");
	const client = new SNSClient({
		region,
		credentials: { accessKeyId: env.SES_ACCESS_KEY_ID, secretAccessKey: env.SES_SECRET_ACCESS_KEY },
	});
	await client.send(new SubscribeCommand({ TopicArn: topicArn, Protocol: "https", Endpoint: endpoint }), {
		abortSignal: AbortSignal.timeout(10_000),
	});
	return endpoint;
}
