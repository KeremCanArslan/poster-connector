import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        // Set here so that a local .dev.vars never changes what the tests see.
        bindings: {
          PUBLIC_URL: "https://posters.test",
          SIGNING_SECRET: "test-only-secret-0123456789abcdef-0123",
          STRIPE_SECRET_KEY: "",
          STRIPE_WEBHOOK_SECRET: "whsec_test_only",
          TEST_MIGRATIONS: await readD1Migrations("migrations"),
        },
      },
    })),
  ],
  test: {
    setupFiles: ["test/setup.ts"],
    // Bundled once instead of loaded as two hundred modules in every test file.
    deps: { optimizer: { ssr: { enabled: true, include: ["stripe"] } } },
  },
});
