import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';

// WEBGIS_CONFIG / WEBGIS_PORT: a coworker's copy starts the server with its own config file (and tests with another
// port); without them nothing changes.
const config = loadConfig(process.env.WEBGIS_CONFIG || undefined);
const port = Number(process.env.WEBGIS_PORT);
if (Number.isInteger(port) && port > 0 && port < 65536) config.port = port;
if (config.sharedFolder?.message) console.log(`Shared folder: ${config.sharedFolder.message}`);
const app = await buildApp(config);
await app.listen({ port: config.port, host: config.host });
console.log(`Web GIS running at http://${config.host}:${config.port}/`);
console.log(`  tiles:     ${config.tilesDir}`);
console.log(`  catalogue: ${config.catalogPath}`);
