import { connectMcpBridge, startStdioMcpServer } from '@x-code/protocols';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const connectIdx = args.indexOf('--connect');
  const socketPath = connectIdx !== -1 ? args[connectIdx + 1] : undefined;
  if (!socketPath) {
    console.error('Usage: mcp-bridge --connect <socketPath>');
    process.exit(1);
  }
  await startStdioMcpServer(connectMcpBridge(socketPath));
  process.stdin.once('end', () => process.exit(0));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
