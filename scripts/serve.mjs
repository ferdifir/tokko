import { createStaticServer } from './server-lib.mjs';

const root = process.argv[2] ?? 'dist';
const port = Number(process.argv[3] ?? 8091);
const prefix = process.argv[4] ?? '/scene/';
const srv = await createStaticServer(root, { prefix, port });
console.log(`Serving ${root} at ${srv.url}`);
process.on('SIGINT', async () => {
  await srv.close();
  process.exit(0);
});
