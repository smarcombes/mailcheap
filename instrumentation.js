import { getConfigProblems } from "./lib/config.js";

// Runs once when a server starts, before it takes requests. Builds skip it, so they need no secrets.
export function register() {
	const problems = getConfigProblems();
	if (problems.length > 0) throw new Error(`MailCheap can't start. ${problems.join(" ")}`);
	// SES_SNS_SUBSCRIBE (lib/ses-sharing.js): the SES topic gets /api/webhooks/ses, without holding up the start.
	if (process.env.NEXT_RUNTIME === "nodejs" && process.env.SES_SNS_TOPIC_ARN) {
		import("./lib/ses-sharing.js")
			.then(({ subscribeSesWebhook }) => subscribeSesWebhook())
			.catch((error) => console.error(`[ses] Couldn't subscribe /api/webhooks/ses to SES_SNS_TOPIC_ARN: ${error.message}`));
	}
}
