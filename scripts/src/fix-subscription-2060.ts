import pg from "pg";

const { Client } = pg;

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${local[0]}***@${domain}`;
}

const EMAIL = "severusnord@gmail.com";
const CORRECT_EXPIRES = "2027-11-08T17:28:39.000Z";

async function main() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error("DATABASE_URL не задан");
    process.exit(1);
  }

  const client = new Client({ connectionString: dbUrl });
  await client.connect();

  const check = await client.query(
    "SELECT id, email, subscription_expires_at FROM users WHERE email = $1",
    [EMAIL],
  );

  if (check.rows.length === 0) {
    console.error(`Пользователь ${maskEmail(EMAIL)} не найден`);
    await client.end();
    process.exit(1);
  }

  const user = check.rows[0];
  console.log(`Текущее значение: ${user.subscription_expires_at}`);
  console.log(`Новое значение:   ${CORRECT_EXPIRES}`);

  await client.query(
    "UPDATE users SET subscription_expires_at = $1 WHERE email = $2",
    [CORRECT_EXPIRES, EMAIL],
  );

  console.log("Обновлено.");
  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
