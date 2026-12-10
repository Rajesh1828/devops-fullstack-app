import "dotenv/config";

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl:
    process.env.DATABASE_URL ?? "postgres://app:app_password@localhost:5432/appdb",
  corsOrigin: process.env.CORS_ORIGIN ?? "*",
  appVersion: process.env.APP_VERSION ?? "dev",
};
