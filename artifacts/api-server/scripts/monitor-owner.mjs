import { createClerkClient } from "@clerk/express";

// Deliberate operator command, never a public endpoint or first-signup grant.
const [action, email] = process.argv.slice(2);
if (!["grant", "revoke"].includes(action) || !email) {
  throw new Error("Usage: pnpm --filter @workspace/api-server monitor-owner <grant|revoke> <verified-email>");
}
const client = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const { data } = await client.users.getUserList({ emailAddress: [email] });
const matches = data.filter((user) => user.emailAddresses.some(
  (address) => address.emailAddress.toLowerCase() === email.toLowerCase() && address.verification?.status === "verified",
));
if (matches.length !== 1) throw new Error("Expected exactly one existing account with that verified email. Sign up and verify it first.");
await client.users.updateUserMetadata(matches[0].id, {
  privateMetadata: { role: action === "grant" ? "owner" : null },
});
console.log(action === "grant" ? "Monitor owner access granted." : "Monitor owner access revoked.");
