import { loadEnv } from "@civ/config";
import { deleteAccount } from "./account";
import { createDb } from "./client";

// Deletes one player's account by email address, for when someone asks us to
// (a parent's request, a name that breaks the rules). Does what the player's
// own "Delete my account" does. See docs/privacy-and-accounts.md.
//
//   node packages/db/dist/delete-account.js someone@example.com
//
// The log line never contains the email address.
const main = async () => {
  const email = process.argv[2]?.trim();
  if (!email || !email.includes("@")) {
    throw new Error("Give the account's email address: delete-account.js someone@example.com");
  }
  const env = loadEnv();
  const { db, sql, close } = createDb(env.databaseUrl, { max: 1 });
  try {
    const found = await sql<{ id: string }[]>`
      select id from users where lower(email) = lower(${email}) and deleted_at is null
    `;
    if (!found[0]) return { status: "not_found" };
    const result = await deleteAccount(db, { userId: Number(found[0].id), now: new Date() });
    return { status: result.status, userId: Number(found[0].id) };
  } finally {
    await close();
  }
};

main()
  .then((result) => {
    console.log(
      JSON.stringify({ event: "db.delete_account", appEnv: loadEnv().appEnv, ...result }),
    );
    if (result.status !== "deleted") process.exit(1);
  })
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "db.delete_account",
        status: "failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exit(1);
  });
