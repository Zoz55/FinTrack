# Deploy FinTrack with Supabase and ChatGPT

## Current installation

The [production website](https://fin-track-seven-beta.vercel.app) uses the [Fintech project](https://supabase.com/dashboard/project/yrkfinkwgzvrhachjngz). Both SQL migrations, [private sign-in and OAuth settings](supabase/config.toml), a confirmed user, the token hook, and the dedicated confidential client are configured. Skip provisioning for this project. The MCP URL is `https://fin-track-seven-beta.vercel.app/mcp`. The OAuth client ID is `12f05696-261b-4c1a-a9c1-55c59c9230e1`. The client secret was displayed once locally. If lost, regenerate it in Supabase and update the ChatGPT connection. Never use the server write key or a Supabase API key in the OAuth fields.

The personal ChatGPT plugin **Fintech** is connected. In a new chat, type `@Fintech` and select it. The registered redirect is the exact callback shown in the owner's ChatGPT form. If recreating the plugin, use **User-Defined OAuth Client**, `client_secret_basic` and `openid`, and compare its new callback URL with the registered URI before authorizing. The server credential is already configured. Writes remain off per account until section 3 step 3. Back up old browser records before import.

Saved plugin description

> Analyze spending, cash flow, and investment returns in FinTrack. Add expenses from messages or receipts, correct existing expenses, and revise budget plans after your review.

Use a dedicated Supabase project and a stable Vercel HTTPS origin. The website talks to Supabase directly. Vercel hosts the PWA, consent path and two [web functions](https://vercel.com/docs/functions/runtimes/node-js). Hosting only `dist/` omits the MCP server. No OpenAI API key, database password or Supabase service key is needed by the app.

## Email sign-up and SMTP

Choose **Sign up** on the sign-in page, enter an email and matching passwords, then follow the confirmation link. Return to FinTrack and sign in. New users start with their own empty ledger. Confirming an address does not connect it to ChatGPT or enable writes. Existing users keep their original sign-in.

[Supabase Auth sends the emails](https://supabase.com/docs/guides/auth/auth-smtp). The Fintech project was configured for Microsoft 365 SMTP on port 587 on 2026-12-22. Vercel production also has the six SMTP settings. Actual delivery remains unverified. To change providers, edit the ignored `.env.local` file. Never put the credentials in a `VITE_` variable. Only the placeholder example belongs in Git.

| Variable | Setting |
| --- | --- |
| SMTP_HOST, SMTP_PORT | Defaults are `smtp.gmail.com` and `587`. Use the values from your provider. |
| SMTP_USER | SMTP login, usually your complete email address |
| SMTP_PASSWORD | Provider-issued SMTP credential, such as a Gmail app password |
| SMTP_FROM | Optional verified sender address. Defaults to the login if it is an email address. |
| SMTP_SENDER_NAME | FinTrack |

From this linked workspace, with the Supabase and Vercel CLIs signed in, run the following commands.

```sh
bun run configure:smtp --check
bun run configure:smtp
```

The check validates the settings and previews the Supabase configuration. It cannot verify delivery. The second command applies only [SMTP settings](scripts/smtp/supabase/config.toml) to the Supabase project identified by `VITE_SUPABASE_URL` and updates the six production Vercel variables for the linked project. The login, password and sender address use Vercel Secrets. Vercel alone cannot change Supabase mail delivery. If an update fails, correct the issue and rerun the command. Test a new sign-up using an inbox you control and check the Auth email rate limits before inviting others.

## 1. Set up the website

1. Export a JSON backup from each browser or old domain that holds data before upgrading. Preserve the original files privately.
2. In a dedicated [Supabase project](https://supabase.com/dashboard), run [migration 001](supabase/migrations/202612210001_fintrack.sql) then [migration 002](supabase/migrations/202612210002_chat_changes.sql), [migration 003](supabase/migrations/202612220003_chat_client_discovery.sql), and [migration 004](supabase/migrations/202612220004_mcp_expense_edit.sql) once each in the SQL editor. Leave `fintrack_private` out of the Data API's exposed schemas. Keep `public` exposed for the ledger RPCs. Keep the default Supabase Auth issuer and use asymmetric JWT signing keys.
3. Under Authentication, enable email sign-ups and email confirmation, leave anonymous sign-in disabled, and set the Site URL to your production origin. See the SMTP instructions above. Deleting a user cascades to their ledger, so export first.
4. Copy the project URL and **publishable** key from Connect into the first two settings below. For local development use an ignored `.env.local` based on [.env.example](.env.example). Restart Vite after edits. Sign in with the user from step 3.
5. Import the repository root into Vercel using `vercel.json`. Set the same variables in the production environment, then build. Use a separate Supabase project for untrusted previews. Never put a secret or service-role key in a VITE variable. The app caches the shell and bundles only. Supabase sign-in state is restored from tab-scoped session storage after refresh; ledger data is always fetched anew. Explicit sign-out clears session storage.

| Variable | Value |
| --- | --- |
| VITE_SUPABASE_URL | `https://PROJECT_REF.supabase.co` |
| VITE_SUPABASE_PUBLISHABLE_KEY | Project's `sb_publishable_…` key |
| FINTRACK_ORIGIN | Canonical origin such as `https://fintrack.example.com`, without a path |
| FINTRACK_TIME_ZONE | IANA time zone for reporting, defaults to `Africa/Cairo` |
| FINTRACK_WRITE_KEY | Server-only random 32-byte value encoded as 64 lowercase hex characters |

The first two settings enable the website. FINTRACK_ORIGIN identifies the MCP resource. The registered OAuth client ID is discovered from the database, not a frontend build variable. The reporting time zone should match the devices used for entering dates. The browser groups by device-local month. Travel across time zones can move records near midnight across a month boundary. If a linked payment fails month validation, use the original time zone and check the payment before editing. The server rejects invalid ledgers.

## 2. Connect ChatGPT

1. In Supabase Authentication set Site URL to the canonical origin, enable [OAuth Server](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication) and set the authorization path to `/oauth/consent`. Leave dynamic registration disabled. Register a dedicated confidential OAuth client for ChatGPT using authorization code and PKCE. Enable the OIDC scopes ChatGPT requests. Keep the secret only in the OAuth client setup in ChatGPT. The client ID is public.
2. Set the origin and reporting zone above, apply the client discovery migration, and redeploy the app. For read-only access run the following SQL after replacing both values. To enable optional writes, use the generated SQL in section 3 instead. The resource must match the complete public MCP URL exactly.

```sql
insert into fintrack_private.mcp_config (client_id, resource)
values ('YOUR_OAUTH_CLIENT_ID', 'https://fintrack.example.com/mcp')
on conflict (singleton) do update
set client_id = excluded.client_id, resource = excluded.resource;
```

3. Under Authentication → Hooks enable **Custom Access Token** and select `public.fintrack_token_hook`. On this dedicated client the hook sets a fixed audience and read permission. The server verifies project JWT signature, claims, issuer, expiry and audience; the database matches the exact registered client ID and resource. A separate owner permission and server credential gate the allowed types of change. Supabase verifies the token again and enforces the account and access rules in PostgreSQL. See [Supabase token security](https://supabase.com/docs/guides/auth/oauth-server/token-security). The OAuth grant permits reading the user's ledger, including notes. The MCP server sends only the requested results to ChatGPT. It cannot replace the ledger or delete transactions.
4. Verify the public URL `https://fintrack.example.com/.well-known/oauth-protected-resource/mcp` returns JSON with the exact resource and Supabase issuer. Ensure Vercel deployment protection does not intercept the production endpoint. Apply appropriate request limits at the host and Supabase. Avoid logging authorization headers, ledger payloads, consent query strings or tool results.
5. In [ChatGPT Plugins](https://chatgpt.com/plugins) select **+ → Add custom MCP server** if available for your account. Enter the HTTPS URL ending in `/mcp`, select OAuth with the predefined client and provide its client ID and secret there. Copy the **exact redirect URI** shown in ChatGPT to the Supabase client's allowlist before connecting. If Supabase initially requires a URI, use your own controlled HTTPS placeholder and replace it before authorizing. Never use a wildcard. See [OpenAI callback requirements](https://developers.openai.com/plugins/build/auth) and [connection instructions](https://developers.openai.com/plugins/deploy/connect-chatgpt).
6. Review the nine tools and create the connection. In a new conversation select FinTrack, sign in to the same FinTrack account and review the consent page. Try “Compare my spending in November and December 2026, in EGP” or “Show my investment results and separate realized from estimated returns.” Compare totals against the website. Transactions omit notes by default. Tool amounts are integer piastres, with 100 per EGP.
7. Revoke access in **Backup & data → Revoke ChatGPT access** and disconnect in ChatGPT. Already issued tokens may last to expiry. To disable all MCP reads immediately, remove the singleton configuration row in Supabase. This leaves website records intact.

## 3. Allow expenses, corrections and allocation revisions

1. Put the same random `FINTRACK_WRITE_KEY` in the ignored local `.env.local` file and the production Vercel server environment. The local setup for this project already has a generated value. For a fresh installation generate a new 32-byte random hexadecimal secret with a password manager. Keep it out of VITE variables, chat, SQL, screenshots and source control. This value is separate from the OAuth client secret.
2. With the production domain configured, run `bun run configure:mcp YOUR_OAUTH_CLIENT_ID`. Apply the resulting SQL once in the project SQL editor. It registers the public client ID, exact resource and only the digest of the server credential. Redeploy after server environment changes.
3. Once the plugin is connected, the website recognizes the registered grant automatically. In the website, choose **Backup & data → ChatGPT → Enable changes**. This grants the linked client permission to stage and confirm one new expense, correction of an existing unlinked expense, or plan revision. It cannot initiate transfers, replace the ledger, delete transactions or post income. Disable changes to remove pending proposals and block further writes immediately.
4. Use a client that supports write tools. Attach the receipt to ChatGPT and ask it to read the image and prepare a FinTrack expense. ChatGPT extracts the details. FinTrack receives structured fields and saves one cash entry using the final EGP total. It never stores the image. Check the amount, merchant, category, local time, account and spending bucket. Missing or uncertain facts need your input. The optional receipt arithmetic checks subtotal plus tax and fees minus discount. Item summaries can go in the note. Never include card numbers.
5. For a plan change, ask for a month and one or more targets. The tool reads the effective allocation, retains unchanged buckets and previews a dated revision. Percentage totals cannot exceed 100%. Fixed amounts can exceed income and trigger a warning. The unallocated remainder stays visible.
6. For an expense correction, use list_transactions to identify the existing ID, then preview_expense_edit with only the fields to change. The preview shows the previous and new values. Confirming replaces that exact entry without creating another; linked investment and recurring payments are excluded. Apply [migration 004](supabase/migrations/202612220004_mcp_expense_edit.sql) once to existing installations before deploying this release, then refresh tools in the connected ChatGPT plugin if needed.
7. Review the preview, then approve in a separate chat message. ChatGPT calls `confirm_change` with the preview ID and approval flag. The server verifies the ticket, session, owner, authorized client and ledger revision. The chat client is responsible for obtaining human approval. Keep its write confirmations enabled. Only the latest preview can be committed within ten minutes. Expired draft details may remain in the private permission row until replaced, committed or disabled. Check the ledger before retrying after a lost response.

## 4. Migrate and verify

On the **same browser and origin** choose **Backup & data → Review old browser data**, or select an exported JSON file. Review counts, income, spending and destination email. Save a copy of the incoming records. Prefer **Merge**. Choose **Replace** only when the incoming file should replace every collection in the signed-in account. Check amounts, dates, schedules and cash links from a second sign-in. The previous IndexedDB data remains untouched. Secure backups separately and configure database backups appropriate for your Supabase plan.

Each account has a single schema-v9 JSONB row with a revision. Writes send the full document after app validation, with a 20 MiB client limit and a 25 MB database limit on PostgreSQL's JSON rendering. The database checks the envelope and revision. The app validates all individual records, links and imports. A stale write fails instead of being replayed. Reload and check current records before retrying an interrupted save. There is no offline write queue or live push. Reopen the app to refresh other devices.

## Release checks

```sh
bun install --frozen-lockfile
bun audit
bun run release
bun run preview
```

The local preview serves the PWA. Run HTTP checks for OAuth and MCP against the Vercel deployment. Tests exercise the migration with emulated Supabase roles in embedded PostgreSQL, the storage and migration logic, and MCP requests with synthetic data. Hosted Auth, consent, network headers and physical devices require separate acceptance. See [TASKS_HUMAN.md](TASKS_HUMAN.md).

For deliberate updates use `bun update`, then audit and run the release checks. Keep the TypeScript tooling and ECharts compatibility ranges. Commit the tested `bun.lock`.
