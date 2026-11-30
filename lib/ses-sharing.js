// An AWS account MailCheap shares with others (other apps, other MailCheap servers). IAM can scope MailCheap's SES keys
// to its share of it: tag conditions for managing resources, a ses:TenantName prefix for sending. For that, every
// tenant and configuration set name starts with SES_NAME_PREFIX, and every tenant, identity and configuration set
// MailCheap creates carries SES_RESOURCE_TAGS. Both unset, names and tags are what they always were.
import { getAppUrl } from "./config.js";

export function getSesNamePrefix(env = process.env) {
	return String(env.SES_NAME_PREFIX ?? "").trim();
}

// "key=value,key2=value2", as SES tags.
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

// SES_SNS_SUBSCRIBE: "true" or "false"; empty, only with SES_NAME_PREFIX, whose scoped keys come with a topic of
// their own (on ExtraOrbital, the SES resource's).
export function shouldSubscribeSesWebhook(env = process.env) {
	const value = String(env.SES_SNS_SUBSCRIBE ?? "").trim().toLowerCase();
	if (value === "true") return true;
	if (value === "false") return false;
	return Boolean(getSesNamePrefix(env));
}

// Subscribes /api/webhooks/ses to SES_SNS_TOPIC_ARN, which then confirms the subscription (lib/sns-webhook.js).
// Subscribing again with the same endpoint is a no-op at SNS, so every server start can ask. Only at a public https
// address: SNS can't reach anything else.
export async function subscribeSesWebhook(env = process.env) {
	const topicArn = String(env.SES_SNS_TOPIC_ARN ?? "").trim();
	if (!shouldSubscribeSesWebhook(env) || !topicArn) return null;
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
