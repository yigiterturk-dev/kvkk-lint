import { describe, it, expect } from "vitest";
import { runChecks, norm, PRIVACY_LINK, type Page, type Site } from "../src/checks.js";

const page = (html: string, url = "https://ornek.com.tr/", setCookies: string[] = []): Page => ({ url, status: 200, setCookies, html });
const site = (pages: Page[], privacy: Page | null = null, cookiePolicy: Page | null = null): Site => ({ home: pages[0], pages, privacy, cookiePolicy, rendered: true });
const ids = (s: Site) => runChecks(s).map((f) => f.id);

const FILL = " lorem".repeat(300);
const FULL_NOTICE = page(`<p>Veri sorumlusu ACME. İşleme amaçları... Aktarılması... Hukuki sebebi... KVKK 11. madde kapsamındaki haklarınız.${FILL}</p>`, "https://ornek.com.tr/kvkk");

describe("norm", () => {
  it("folds Turkish letters", () => expect(norm("ÇEREZ İletişim Aydınlatma")).toBe("cerez iletisim aydinlatma"));
});

describe("links", () => {
  it("lighting category is not a privacy notice", () => {
    expect(PRIVACY_LINK.test(norm("/dekorasyon-ve-aydinlatma Aydınlatma"))).toBe(false);
    expect(PRIVACY_LINK.test(norm("/kvkk-aydinlatma-metni"))).toBe(true);
  });
});

describe("trackers", () => {
  it("flags GA loaded without consent and no banner", () => {
    const s = site([page(`<script async src="https://www.googletagmanager.com/gtag/js?id=G-X"></script>`)]);
    expect(ids(s)).toEqual(expect.arrayContaining(["trackers-before-consent", "no-consent-banner"]));
  });
  it("accepts scripts gated by a CMP", () => {
    const s = site([page(`<script type="text/plain" data-cookieconsent="statistics" src="https://connect.facebook.net/x.js"></script><script src="https://consent.cookiebot.com/uc.js"></script>`)]);
    expect(ids(s)).not.toContain("trackers-before-consent");
  });
  it("accepts Google Consent Mode default denied", () => {
    const s = site([page(`<script>gtag('consent','default',{analytics_storage:'denied'});</script><script src="https://www.googletagmanager.com/gtag/js"></script>`)]);
    expect(ids(s)).not.toContain("trackers-before-consent");
  });
  it("flags tracking cookies set by the server", () => {
    expect(ids(site([page("<p>x</p>", undefined, ["_ga=GA1.2; Path=/"])]))).toContain("tracking-cookie-on-first-response");
  });
});

describe("privacy notice", () => {
  it("JS-only home page makes no absence claims", () => {
    const f = ids({ ...site([page(`<div id="root"></div><button>Sepete ekle</button>`)]), rendered: false });
    expect(f).toContain("site-not-rendered");
    expect(f).not.toContain("no-privacy-notice");
    expect(f).not.toContain("ecommerce-docs-missing");
  });
  it("missing notice is high", () => expect(ids(site([page("<p>x</p>")]))).toContain("no-privacy-notice"));
  it("complete notice passes", () => {
    const f = runChecks(site([page("<p>x</p>")], FULL_NOTICE));
    expect(f.map((x) => x.id)).not.toContain("privacy-notice-incomplete");
    expect(f.map((x) => x.id)).not.toContain("privacy-notice-no-kvkk");
  });
  it("JS-rendered notice is unverifiable, not missing", () => {
    const f = runChecks(site([page("<p>x</p>")], page(`<div id="app"></div><script>${" x".repeat(5000)}</script>`, "https://ornek.com.tr/kvkk")));
    expect(f.map((x) => x.id)).toContain("privacy-notice-unverifiable");
    expect(f.map((x) => x.id)).not.toContain("privacy-notice-incomplete");
  });
  it("tracker with a CMP present is medium, not high", () => {
    const f = runChecks(site([page(`<script src="https://cdn.cookielaw.org/x.js"></script><script src="https://securepubads.g.doubleclick.net/tag/js/gpt.js"></script>`)], FULL_NOTICE));
    expect(f.find((x) => x.id === "trackers-before-consent")?.severity).toBe("medium");
  });
  it("lists missing m.10 elements", () => {
    const f = runChecks(site([page("<p>x</p>")], page(`<p>KVKK kapsamında gizlilik politikamız.${FILL}</p>`, "https://ornek.com.tr/kvkk")));
    expect(f.find((x) => x.id === "privacy-notice-incomplete")?.title).toContain("veri sorumlusunun kimliği");
  });
});

describe("forms", () => {
  const form = (inner: string) => site([page(`<form><input type="email" name="email">${inner}<button>Gönder</button></form>`)], FULL_NOTICE);
  it("pre-checked box", () => expect(ids(form(`<label><input type="checkbox" checked> Kampanyalardan haberdar olmak istiyorum</label>`))).toContain("prechecked-consent"));
  it("bundled consent", () => expect(ids(form(`<label><input type="checkbox"> Aydınlatma metnini okudum, açık rıza veriyorum ve onaylıyorum</label>`))).toContain("bundled-consent"));
  it("no notice link in form", () => expect(ids(form(""))).toContain("form-no-notice"));
  it("notice link present", () => expect(ids(form(`<a href="/kvkk">Aydınlatma Metni</a>`))).not.toContain("form-no-notice"));
  it("newsletter without commercial consent", () => expect(ids(form(`<p>Bültene abone ol</p>`))).toContain("newsletter-no-consent"));
  it("newsletter with İYS consent", () => {
    expect(ids(form(`<p>Bültene abone ol</p><label><input type="checkbox"> Ticari elektronik ileti almayı kabul ediyorum</label>`))).not.toContain("newsletter-no-consent");
  });
  it("login form does not need a notice link", () => {
    expect(ids(site([page(`<form><input type="email" name="email"><input type="password"></form>`)], FULL_NOTICE))).not.toContain("form-no-notice");
  });
  it("search form is not personal data", () => {
    expect(ids(site([page(`<form><input type="search" name="q"></form>`)], FULL_NOTICE))).not.toContain("form-no-notice");
  });
});

describe("third parties and e-commerce", () => {
  it("google fonts", () => expect(ids(site([page(`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">`)], FULL_NOTICE))).toContain("google-fonts-remote"));
  it("shop without distance-sales docs", () => {
    const f = runChecks(site([page(`<button>Sepete ekle</button><a href="/iade">İade</a>`)], FULL_NOTICE));
    const e = f.find((x) => x.id === "ecommerce-docs-missing");
    expect(e?.title).toContain("Mesafeli satış sözleşmesi");
    expect(e?.title).not.toContain("İade");
  });
  it("non-shop has no e-commerce findings", () => expect(ids(site([page("<p>Blog</p>")], FULL_NOTICE))).not.toContain("etbis-check"));
});

describe("non-KVKK notice", () => {
  it("English GDPR-only policy gets a single no-kvkk finding", () => {
    const f = runChecks(site([page("<p>x</p>")], page(`<p>Privacy statement under GDPR.${" lorem".repeat(300)}</p>`, "https://x.com/privacy"))).map((x) => x.id);
    expect(f).toContain("privacy-notice-no-kvkk");
    expect(f).not.toContain("privacy-notice-incomplete");
  });
});
