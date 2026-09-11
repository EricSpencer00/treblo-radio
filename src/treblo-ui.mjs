import fs from "node:fs";
import { Builder, By, Key, until } from "selenium-webdriver";
import chrome from "selenium-webdriver/chrome.js";

const quoteXPath = (value) => {
  const text = String(value);
  if (!text.includes("'")) return `'${text}'`;
  if (!text.includes('"')) return `"${text}"`;
  return `concat(${text.split("'").map((part) => `'${part}'`).join(', "\'", ')})`;
};

export class ArtistTagRejected extends Error {
  constructor(message) {
    super(message);
    this.status = 403;
    this.code = "ARTIST_TAG_REJECTED";
  }
}

export class TrebloUiClient {
  constructor({ chromeProfile, trebloUiUrl, uiActionDelayMs = 1500, uiCooldownMs = 30_000 }) {
    this.chromeProfile = chromeProfile;
    this.trebloUiUrl = trebloUiUrl;
    this.uiActionDelayMs = uiActionDelayMs;
    this.uiCooldownMs = uiCooldownMs;
    this.driver = null;
    this.pending = null;
    this.lastSubmittedAt = 0;
  }

  get hasKey() {
    return true;
  }

  async pause() {
    await new Promise((resolve) => setTimeout(resolve, this.uiActionDelayMs));
  }

  async start() {
    if (this.driver) {
      const currentUrl = await this.driver.getCurrentUrl();
      if (!currentUrl.includes("/create")) {
        await this.driver.get(this.trebloUiUrl);
        await this.waitForLogin();
      }
      return this.driver;
    }
    fs.mkdirSync(this.chromeProfile, { recursive: true });
    const options = new chrome.Options();
    options.addArguments(`--user-data-dir=${this.chromeProfile}`);
    options.addArguments("--no-first-run", "--no-default-browser-check");
    this.driver = await new Builder().forBrowser("chrome").setChromeOptions(options).build();
    await this.driver.get(this.trebloUiUrl);
    await this.waitForLogin();
    return this.driver;
  }

  async waitForLogin() {
    await this.driver.wait(async () => {
      const url = await this.driver.getCurrentUrl();
      const loginLinks = await this.driver.findElements(By.css("a[href*='/login'], a[href*='sign-in']"));
      const loginVisible = (await Promise.all(loginLinks.map((link) => link.isDisplayed()))).some(Boolean);
      return !/\/login(?:\?|$)|sign-in/i.test(url) && !loginVisible;
    }, 180_000, "Treblo login did not complete within three minutes.");
    await this.pause();
  }

  async visible(locator) {
    const elements = await this.driver.findElements(locator);
    for (const element of elements) {
      if (await element.isDisplayed()) return element;
    }
    return null;
  }

  async clickVisible(locator, label) {
    const element = await this.visible(locator);
    if (!element) throw new Error(`Could not find the Treblo ${label} control.`);
    await element.click();
    await this.pause();
    return element;
  }

  async openAdvanced() {
    const advanced = await this.visible(By.xpath("//*[@role='tab' and normalize-space(.)='Advanced']"));
    if (advanced && (await advanced.getAttribute("aria-selected")) !== "true") {
      await advanced.click();
      await this.pause();
    }
    await this.driver.wait(until.elementLocated(By.xpath("//*[@role='tabpanel' and .//*[@role='radiogroup' and @aria-label='Style tags']]")), 15_000);
  }

  async chooseRadio(groupLabel, radioLabel) {
    const locator = By.xpath(`//*[@role='radiogroup' and @aria-label=${quoteXPath(groupLabel)}]//*[@role='radio' and normalize-space(.)=${quoteXPath(radioLabel)}]`);
    const radio = await this.visible(locator);
    if (!radio) throw new Error(`Could not find the ${radioLabel} ${groupLabel} option.`);
    if ((await radio.getAttribute("aria-checked")) !== "true") {
      await radio.click();
      await this.pause();
    }
  }

  async searchInput() {
    return this.driver.wait(until.elementLocated(By.css("input[placeholder='Search for styles']")), 15_000);
  }

  async exactSuggestion(label) {
    const candidates = await this.driver.findElements(By.xpath(`//*[normalize-space(text())=${quoteXPath(label)}]`));
    for (const candidate of candidates.reverse()) {
      if (await candidate.isDisplayed()) return candidate;
    }
    return null;
  }

  async styleError() {
    const elements = await this.driver.findElements(By.css("[role='alert'], [data-sonner-toast], [aria-live='assertive']"));
    for (const element of elements) {
      if (await element.isDisplayed()) {
        const message = (await element.getText()).trim();
        if (message) return message;
      }
    }
    return "";
  }

  async addTag(label, { artist = false, fallbacks = [] } = {}) {
    const candidates = [label, ...fallbacks.filter((candidate) => candidate !== label)];
    const input = await this.searchInput();
    for (const candidate of candidates) {
      await input.clear();
      await input.sendKeys(candidate);
      await this.pause();
      const suggestion = await this.exactSuggestion(candidate);
      if (suggestion) await suggestion.click();
      else if (artist) await input.sendKeys(Key.ENTER);
      else await input.sendKeys(Key.ARROW_DOWN, Key.ENTER);
      await this.pause();
      if (!(await input.getAttribute("value"))) return candidate;
      const error = await this.styleError();
      if (error && /rate|limit|too many|blocked/i.test(error)) throw new Error(`Treblo stopped the UI flow: ${error}`);
    }
    if (artist) throw new ArtistTagRejected(`Treblo rejected the artist tag: ${label}`);
    throw new Error(`Treblo did not accept a style tag or fallback for: ${label}`);
  }

  async chooseLyricsAuto() {
    await this.chooseRadio("Lyrics type", "Auto");
  }

  async generateSong({ tags, prompt }) {
    if (Date.now() - this.lastSubmittedAt < this.uiCooldownMs) {
      await new Promise((resolve) => setTimeout(resolve, this.uiCooldownMs - (Date.now() - this.lastSubmittedAt)));
    }
    await this.start();
    await this.openAdvanced();
    const reset = await this.visible(By.css("button[aria-label='Reset these generation inputs']"));
    if (reset) {
      await reset.click();
      await this.pause();
    }
    await this.chooseRadio("Style tags", "Manual");
    const [artist, styleOne, styleTwo] = tags;
    await this.addTag(artist, { artist: true });
    await this.addTag(styleOne, { fallbacks: styleOne.toLowerCase() === "rap" ? ["hip hop", "hip-hop"] : [] });
    await this.addTag(styleTwo, { fallbacks: ["hip hop", "hip-hop", "rap"] });
    await this.chooseLyricsAuto();

    const lyrics = await this.visible(By.xpath("//*[@role='radiogroup' and @aria-label='Lyrics type']//*[@role='radio' and normalize-space(.)='Auto']"));
    if (!lyrics || (await lyrics.getAttribute("aria-checked")) !== "true") throw new Error("Treblo did not switch lyrics to Auto.");
    const generate = await this.visible(By.xpath("//button[normalize-space(.)='Generate']"));
    if (!generate || !(await generate.isEnabled())) {
      const error = await this.styleError();
      if (/artist|tag/i.test(error)) throw new ArtistTagRejected(error || `Treblo rejected the artist tag: ${artist}`);
      throw new Error(error || "Treblo's Generate button is unavailable.");
    }
    await generate.click();
    this.lastSubmittedAt = Date.now();
    await this.pause();
    const submissionError = await this.styleError();
    if (submissionError && /artist|tag|not allowed|unsupported/i.test(submissionError)) {
      throw new ArtistTagRejected(submissionError);
    }
    if (submissionError && /rate|limit|credit|sign in|unauthor/i.test(submissionError)) {
      throw new Error(`Treblo stopped the UI flow: ${submissionError}`);
    }
    const url = await this.driver.getCurrentUrl();
    return { ui_url: url, submitted_at: new Date().toISOString(), prompt };
  }

  async createGeneration(request) {
    this.pending = request;
    return { task_id: `ui_${Date.now()}` };
  }

  async waitForCompletion(taskId, onStatus = () => {}) {
    if (!this.pending) throw new Error(`No pending UI generation for ${taskId}.`);
    onStatus("GENERATING");
    const result = await this.generateSong(this.pending);
    this.pending = null;
    onStatus("SUBMITTED");
    return result;
  }

  async close() {
    if (this.driver) await this.driver.quit();
    this.driver = null;
  }
}
