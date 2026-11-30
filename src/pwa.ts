import { APP } from './core/runtime';
import { BrowserPlatform } from './platform/browser-platform';
import { registerPresentationPwa } from './platform/pwa-registration';
const PWA={
 register(){return registerPresentationPwa(BrowserPlatform.pwa)}
};
if(APP.offlineEdition)PWA.register();
export { PWA };
