-- Undoes 0007_sign-in-code.sql.
ALTER TABLE "magic_link_tokens" DROP COLUMN "code_attempts";
ALTER TABLE "magic_link_tokens" DROP COLUMN "code_hash";
