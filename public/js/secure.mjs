// Imported first by app.mjs. A page that arrived unencrypted moves to https, and nothing after this line runs:
// app.mjs waits for this module, so no form is ever drawn on such a page.
import { secureAddress } from './address.mjs';

const secure = secureAddress(location.href);
if (secure) {
  location.replace(secure);
  await new Promise(() => {});
}
