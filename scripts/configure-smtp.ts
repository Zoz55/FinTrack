// Operator-only setup. The browser and Vercel functions never send mail themselves.
export function smtpSettings(env: Record<string, string | undefined>) {
  const user = env.SMTP_USER?.trim() ?? '';
  const password = env.SMTP_PASSWORD ?? '';
  const host = env.SMTP_HOST?.trim() ?? '';
  const port = env.SMTP_PORT?.trim() ?? '';
  const from = env.SMTP_FROM?.trim() || user;
  const sender = env.SMTP_SENDER_NAME?.trim() || 'FinTrack';
  if (!user || !password.trim() || [user, password.trim(), from].includes('NOT_CONFIGURED')) {
    throw new Error('Set SMTP_USER and SMTP_PASSWORD in .env.local before configuring email.');
  }
  if (!/^[a-z0-9][a-z0-9.-]+$/i.test(host) || !/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535)
    throw new Error('Check SMTP_HOST and SMTP_PORT.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from) || [user, password, sender].some(s => /[\r\n]/.test(s)))
    throw new Error('Use a verified email for SMTP_FROM and single-line SMTP settings.');
  return { SMTP_HOST: host, SMTP_PORT: port, SMTP_USER: user, SMTP_PASSWORD: password,
    SMTP_FROM: from, SMTP_SENDER_NAME: sender };
}

async function configure() {
  const values = smtpSettings(process.env);
  const project = process.env.VITE_SUPABASE_URL?.match(/^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/)?.[1];
  if (!project) throw new Error('Check VITE_SUPABASE_URL in .env.local.');
  const linked = await Bun.file('.vercel/project.json').json();
  if (!linked.projectId || !linked.projectName) throw new Error('Link the Vercel project first.');

  async function run(args: string[], step: string, stdin?: string) {
    // Suppress CLI diffs and errors that could include mail credentials.
    const proc = Bun.spawn(['bunx', ...args], {
      stdin: stdin === undefined ? 'ignore' : new Blob([stdin]),
      stdout: 'ignore', stderr: 'ignore', env: {...process.env, ...values}
    });
    if (await proc.exited !== 0) throw new Error(step + ' failed. Verify CLI login and settings, then retry.');
    console.log(step + ' succeeded.');
  }
  const base = ['supabase@latest','config'];
  const options = ['--workdir','scripts/smtp','--output-format','text'];
  await run([...base,'validate',...options,'--resolve-env'], 'SMTP validation');
  await run([...base,'diff',...options,'--remote='+project], 'Supabase SMTP preview');
  if (process.argv.includes('--check')) return;
  console.log('Updating Supabase ' + project + ' and Vercel production for ' + linked.projectName + '.');
  await run([...base,'push',...options,'--remote='+project,'--yes'], 'Supabase SMTP configuration');
  for (const [name,value] of Object.entries(values)) {
    const secret = ['SMTP_PASSWORD','SMTP_USER','SMTP_FROM'].includes(name);
    await run(['--bun','vercel@latest','env','add',name,'--project',linked.projectId,
      '--environment','production','--force','--yes',secret ? '--sensitive' : '--no-sensitive'],
      'Vercel ' + name, value);
  }
}

if (import.meta.main) {
  configure().catch(error => { console.error(error.message); process.exitCode = 1; });
}
