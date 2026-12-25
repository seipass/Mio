import { createMioServer } from './server.js';

const instance = createMioServer();

async function main(): Promise<void> {
  const { host, port } = await instance.start();
  console.log(`Mio server listening on http://${host}:${port}`);
}

const shutdown = async (): Promise<void> => {
  console.log('Shutting down Mio server...');
  await instance.close();
  process.exit(0);
};

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});

void main().catch((err) => {
  console.error('Failed to start Mio server:', err);
  process.exit(1);
});
