import { connectBrowserChild } from '../runtime/src/sdk/child-sdk.mjs';
import { createInlaySDK } from './inlay-sdk.mjs';
const config = globalThis.applicationHostConfig;
globalThis.inlayHost = connectBrowserChild({ ...config, manifest: { appId: config.appId } });
globalThis.inlay = createInlaySDK({ host: globalThis.inlayHost, config }).inlay;
