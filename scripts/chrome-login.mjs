import fs from "node:fs";
import readline from "node:readline";
import { Builder, until } from "selenium-webdriver";
import chrome from "selenium-webdriver/chrome.js";
import { config } from "../src/config.mjs";

fs.mkdirSync(config.chromeProfile, { recursive: true });
const options = new chrome.Options();
options.addArguments(`--user-data-dir=${config.chromeProfile}`);
options.addArguments("--no-first-run", "--no-default-browser-check");

const driver = await new Builder().forBrowser("chrome").setChromeOptions(options).build();
await driver.get(config.trebloLoginUrl);
console.log("A visible Chrome window is open. Sign in to Treblo there, then return to this terminal.");
console.log("This helper only waits for the URL to leave the login page; it never reads cookies, localStorage, headers, or tokens.");

try {
  await driver.wait(async () => {
    const current = await driver.getCurrentUrl();
    return current.includes("treblo.com") && !/login|sign-in/i.test(current);
  }, 180_000);
  console.log("Treblo login appears complete. Press Enter to close the helper browser.");
} catch {
  console.log("The login page did not change within three minutes. You can still close the browser manually.");
}

const input = readline.createInterface({ input: process.stdin, output: process.stdout });
input.once("line", async () => {
  await driver.quit();
  input.close();
});
