import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { initializeApp } from "firebase/app";
import { firebaseConfig, recaptchaSiteKey } from "../config";

/** Loaded only when a guest sends an order, so the menu itself ships without Firebase. */
const app = initializeApp(firebaseConfig, "qr-menu");
const appCheck = initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey), isTokenAutoRefreshEnabled: false });

export async function appCheckToken(): Promise<string> {
  return (await getToken(appCheck)).token;
}
