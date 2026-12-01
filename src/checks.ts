import { parse, type HTMLElement } from "node-html-parser";

export type Severity = "high" | "medium" | "low" | "info";
export const SEVERITY_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2, info: 3 };

export interface Finding {
  id: string;
  severity: Severity;
  title: string;
  evidence: string;
  fix: string;
  /** Dayanak: kanun/yönetmelik/rehber maddesi. */
  law: string;
}

export interface Page {
  url: string;
  status: number;
  setCookies: string[];
  html: string;
}

export interface Site {
  home: Page;
  pages: Page[]; // home dahil
  privacy: Page | null;
  cookiePolicy: Page | null;
  /** Ana sayfa sunucuda çizilmiş mi (yeterli bağlantı var mı). false ise "yok" iddiası kurulmaz. */
  rendered: boolean;
}

/** Küçük harf + Türkçe karakterleri ASCII'ye indirger (eşleştirme için). */
export function norm(s: string): string {
  return s
    .toLocaleLowerCase("tr")
    .replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ş/g, "s").replace(/ü/g, "u")
    .replace(/\s+/g, " ");
}

const root = (p: Page) => parse(p.html, { lowerCaseTagName: true, comment: false });
const text = (el: HTMLElement) => norm(el.textContent);

// "aydinlatma" tek başına aranmaz: e-ticarette "aydınlatma" bir ürün kategorisi (lamba).
export const PRIVACY_LINK = /kvkk|aydinlatma[- _]metni|kisisel[- _]?veri|gizlilik|privacy/;
/** Öncelik sırası: önce KVKK metni, sonra genel gizlilik politikası. */
export const PRIVACY_PRIORITY = [/kvkk|aydinlatma[- _]metni|kisisel[- _]?veri/, /gizlilik|privacy/];
export const COOKIE_LINK = /cerez|cookie/;

const TRACKERS: [RegExp, string][] = [
  [/googletagmanager\.com|google-analytics\.com|gtag\(/, "Google Analytics / Tag Manager"],
  [/connect\.facebook\.net|fbq\(/, "Meta Pixel"],
  [/static\.hotjar\.com|hotjar/, "Hotjar"],
  [/clarity\.ms/, "Microsoft Clarity"],
  [/analytics\.tiktok\.com|ttq\./, "TikTok Pixel"],
  [/mc\.yandex\.ru|ym\(\d/, "Yandex Metrica"],
  [/snap\.licdn\.com/, "LinkedIn Insight"],
  [/static\.ads-twitter\.com/, "X (Twitter) Pixel"],
  [/doubleclick\.net|googleadservices\.com/, "Google Ads"],
];

const CMPS: [RegExp, string][] = [
  [/cookiebot/, "Cookiebot"], [/onetrust|cookielaw\.org/, "OneTrust"], [/cookieyes/, "CookieYes"],
  [/iubenda/, "iubenda"], [/klaro/, "Klaro"], [/complianz/, "Complianz"], [/osano/, "Osano"],
  [/usercentrics/, "Usercentrics"], [/termly/, "Termly"], [/cookie-?consent|cookieconsent/, "cookieconsent"],
];

const TRACKING_COOKIES = /^(_ga|_gid|_gat|_gcl|_fbp|_fbc|_hj|_clck|_clsk|_ym|_tt_|_ttp|li_|_uet)/;

/** Script bir onay mekanizmasıyla bekletiliyor mu (CMP'lerin yaygın işaretleri). */
function gated(tag: HTMLElement): boolean {
  const type = (tag.getAttribute("type") ?? "").toLowerCase();
  if (type === "text/plain" || type === "text/x-consent") return true;
  if (/optanon-category|cmplz|cookieconsent|cookie-?category/i.test(tag.getAttribute("class") ?? "")) return true;
  return Object.keys(tag.attributes).some((a) => /consent|cookie-?category|data-category|data-cookiescript/i.test(a));
}

function consentModeDenied(html: string): boolean {
  return /gtag\(\s*['"]consent['"]\s*,\s*['"]default['"][\s\S]{0,400}?denied/.test(html);
}

export function checkTrackers(site: Site): Finding[] {
  const out: Finding[] = [];
  const hits = new Map<string, string>(); // tracker → sayfa
  for (const p of site.pages) {
    const denied = consentModeDenied(p.html);
    for (const s of root(p).querySelectorAll("script")) {
      if (gated(s)) continue;
      const body = (s.getAttribute("src") ?? "") + " " + s.innerHTML;
      for (const [re, name] of TRACKERS) {
        if (!re.test(body)) continue;
        if (denied && /Google/.test(name)) continue; // Consent Mode varsayılanı "denied"
        if (!hits.has(name)) hits.set(name, p.url);
      }
    }
  }
  const cms = detectCmp(site);
  if (hits.size) {
    out.push({
      id: "trackers-before-consent",
      severity: cms.length || [...hits.keys()].every((n) => /Google Analytics/.test(n)) ? "medium" : "high",
      title: `Onay işareti olmadan yüklenen izleme betiği: ${[...hits.keys()].join(", ")}`,
      evidence: [...hits].map(([n, u]) => `${n} → ${u}`).join("\n") +
        (cms.length ? `\nSitede onay aracı var (${cms.join(", ")}); otomatik engelleme yapıyorsa bu bulgu geçersizdir.` : "") +
        "\nStatik HTML'e göre; Tag Manager içinden onay yönetiliyor olabilir. Tarayıcıda onay vermeden ağ isteklerine bakarak doğrulayın.",
      fix: "Analitik ve reklam betiklerini kullanıcı çerez bannerından onay verene kadar yüklemeyin (type=\"text/plain\" + CMP ya da Google Consent Mode varsayılanı 'denied').",
      law: "KVKK m.5 (açık rıza), KVKK Çerez Uygulamaları Rehberi (2022)",
    });
    if (!cms.length && site.rendered) {
      out.push({
        id: "no-consent-banner",
        severity: "medium",
        title: "İzleme betiği var ama sayfa HTML'inde çerez onay bannerı bulunamadı",
        evidence: "Bilinen bir onay yönetim aracı (Cookiebot, OneTrust, CookieYes…) ya da \"çerez\" + \"kabul\" + \"reddet\" metni içeren bir banner yok. Banner JavaScript ile sonradan ekleniyorsa görünmez; tarayıcıda kontrol edin.",
        fix: "Zorunlu olmayan çerezler için onay bannerı ekleyin. Kabul ve Reddet seçenekleri eşit görünürlükte olmalı.",
        law: "KVKK m.5, KVKK Çerez Uygulamaları Rehberi (2022)",
      });
    }
  }
  return out;
}

export function detectCmp(site: Site): string[] {
  const found = new Set<string>();
  for (const p of site.pages) {
    const h = p.html.toLowerCase();
    for (const [re, name] of CMPS) if (re.test(h)) found.add(name);
    const t = norm(root(p).textContent);
    if (/cerez|cookie/.test(t) && /kabul|accept/.test(t) && /reddet|kabul etme|reject|decline/.test(t)) found.add("özel banner");
  }
  return [...found];
}

export function checkCookies(site: Site): Finding[] {
  const names = [...new Set(site.pages.flatMap((p) => p.setCookies.map((c) => c.split("=")[0].trim())))];
  const tracking = names.filter((n) => TRACKING_COOKIES.test(n));
  const out: Finding[] = [];
  if (tracking.length) {
    out.push({
      id: "tracking-cookie-on-first-response",
      severity: "high",
      title: `Sunucu ilk yanıtta izleme çerezi bırakıyor: ${tracking.join(", ")}`,
      evidence: `Set-Cookie: ${tracking.join(", ")}`,
      fix: "Analitik/reklam çerezlerini onay alınmadan yazmayın.",
      law: "KVKK m.5, KVKK Çerez Uygulamaları Rehberi (2022)",
    });
  }
  if (names.length) {
    out.push({
      id: "cookie-inventory",
      severity: "info",
      title: `İlk yanıtta ${names.length} çerez yazılıyor`,
      evidence: names.join(", "),
      fix: "Her çerezin zorunlu olup olmadığını ve süresini çerez politikasında listeleyin. Tarayıcıda JavaScript ile yazılan çerezler bu listede yok.",
      law: "KVKK m.10",
    });
  }
  if ((names.length || checkTrackers(site).length) && !site.cookiePolicy && site.rendered) {
    out.push({
      id: "no-cookie-policy",
      severity: site.privacy ? "low" : "medium",
      title: "Çerez politikası bağlantısı bulunamadı",
      evidence: site.privacy
        ? "Ayrı bir çerez politikası bağlantısı yok; çerez bilgisi aydınlatma metninin içinde olabilir, kontrol edin."
        : "Sayfalarda \"çerez\" ya da \"cookie\" içeren bir politika bağlantısı yok.",
      fix: "Hangi çerezin, hangi amaçla, ne kadar süre tutulduğunu anlatan bir çerez politikası yayınlayın ve footer'dan bağlayın.",
      law: "KVKK m.10, KVKK Çerez Uygulamaları Rehberi (2022)",
    });
  }
  return out;
}

/** Aydınlatma metninde KVKK m.10'un saydığı unsurlar. */
const M10: [string, RegExp][] = [
  ["veri sorumlusunun kimliği", /veri sorumlusu/],
  ["işleme amaçları", /amac/],
  ["kimlere ve hangi amaçla aktarılacağı", /aktar/],
  ["toplama yöntemi ve hukuki sebep", /hukuki sebe/],
  ["m.11 kapsamındaki haklar", /11\. madde|madde 11|m\. ?11|11 ?(inci|'inci)|silinmesini|duzeltilmesini/],
];

export function checkPrivacy(site: Site): Finding[] {
  if (!site.privacy && !site.rendered) {
    return [{
      id: "site-not-rendered",
      severity: "info",
      title: "Ana sayfa JavaScript ile çiziliyor ya da bot engeli var; bağlantılar okunamadı",
      evidence: site.home.url,
      fix: "Aydınlatma metni, çerez politikası ve form bulguları doğrulanamadı; bu başlıkları tarayıcıda elle kontrol edin.",
      law: "-",
    }];
  }
  if (!site.privacy) {
    return [{
      id: "no-privacy-notice",
      severity: "high",
      title: "KVKK aydınlatma metni / gizlilik politikası bağlantısı bulunamadı",
      evidence: "Taranan sayfalarda kvkk, aydınlatma, kişisel veri, gizlilik ya da privacy içeren bir bağlantı yok.",
      fix: "Kişisel veri toplanan her sitede, veri toplanmadan önce erişilebilen bir aydınlatma metni yayınlayın ve footer'dan bağlayın.",
      law: "KVKK m.10, Aydınlatma Yükümlülüğü Tebliği",
    }];
  }
  const r = parse(site.privacy.html);
  r.querySelectorAll("script, style, noscript, header, nav, footer, aside, [role=navigation]").forEach((e) => e.remove());
  const t = norm(r.textContent);
  if (t.split(" ").length < 300) {
    return [{
      id: "privacy-notice-unverifiable",
      severity: "info",
      title: "Aydınlatma metni bulundu ama içeriği okunamadı (JavaScript ile yükleniyor ya da çok kısa)",
      evidence: site.privacy.url,
      fix: "Metni elle kontrol edin: veri sorumlusu, amaçlar, aktarım, toplama yöntemi ve hukuki sebep, m.11 hakları.",
      law: "KVKK m.10",
    }];
  }
  if (!/kvkk|6698|kisisel verilerin korunmasi/.test(t)) {
    return [{
      id: "privacy-notice-no-kvkk",
      severity: "medium",
      title: "Gizlilik metni KVKK'ya (6698) atıf yapmıyor",
      evidence: site.privacy.url,
      fix: "Türkiye'deki kullanıcılar için 6698 sayılı KVKK'ya göre hazırlanmış bir aydınlatma metni ekleyin; GDPR metni tek başına yetmez.",
      law: "KVKK m.10",
    }];
  }
  const out: Finding[] = [];
  const missing = M10.filter(([, re]) => !re.test(t)).map(([n]) => n);
  if (missing.length) {
    out.push({
      id: "privacy-notice-incomplete",
      severity: "medium",
      title: `Aydınlatma metninde bulunamayan unsurlar: ${missing.join(", ")}`,
      evidence: site.privacy.url,
      fix: "Aydınlatma metni m.10'daki unsurların tamamını içermeli. Metin farklı ifadeler kullanıyorsa elle kontrol edin.",
      law: "KVKK m.10, Aydınlatma Yükümlülüğü Tebliği",
    });
  }
  return out;
}

const PERSONAL_INPUT = /e-?posta|email|mail|telefon|phone|tel|gsm|ad ?soyad|name|tc ?kimlik|tckn/;
const NEWSLETTER = /bulten|newsletter|abone ol|subscribe|kampanya|firsatlar/;
const COMMERCIAL_CONSENT = /ticari (elektronik )?ileti|elektronik ileti|kampanya|pazarlama|iys|tanitim/;

export function checkForms(site: Site): Finding[] {
  const out: Finding[] = [];
  const add = (f: Finding) => { if (!out.some((o) => o.id === f.id)) out.push(f); };
  for (const p of site.pages) {
    for (const form of root(p).querySelectorAll("form")) {
      const inputs = form.querySelectorAll("input, textarea");
      const personal = inputs.some((i) => i.getAttribute("type") === "email" || i.getAttribute("type") === "tel" ||
        PERSONAL_INPUT.test(norm(`${i.getAttribute("name") ?? ""} ${i.getAttribute("placeholder") ?? ""} ${i.getAttribute("id") ?? ""}`)));
      if (!personal) continue;
      const ft = text(form);
      const boxes = form.querySelectorAll('input[type="checkbox"]');
      const labelOf = (b: HTMLElement) => {
        const id = b.getAttribute("id");
        const lab = (id && form.querySelector(`label[for="${id}"]`)) || b.closest("label") || b.parentNode;
        return lab ? text(lab as HTMLElement) : "";
      };

      if (p.url.startsWith("http:")) {
        add({ id: "form-over-http", severity: "high", title: "Kişisel veri formu şifrelenmemiş HTTP üzerinden gönderiliyor", evidence: p.url,
          fix: "Siteyi tamamen HTTPS'e taşıyın.", law: "KVKK m.12 (veri güvenliği)" });
      }
      for (const b of boxes) {
        if (b.getAttribute("checked") === undefined) continue;
        add({ id: "prechecked-consent", severity: "high", title: "Önceden işaretlenmiş onay kutusu", evidence: `${p.url}\n"${labelOf(b).slice(0, 140)}"`,
          fix: "Onay kutuları boş gelmeli. Önceden işaretli kutu özgür iradeyle verilmiş açık rıza sayılmaz.",
          law: "KVKK m.3 (açık rıza tanımı), 6563 m.6" });
      }
      for (const b of boxes) {
        const l = labelOf(b);
        if (/aydinlatma/.test(l) && /acik riza|riza gosteriyorum|onayliyorum|kabul ediyorum/.test(l)) {
          add({ id: "bundled-consent", severity: "medium", title: "Aydınlatma metni ile açık rıza tek kutuda birleştirilmiş", evidence: `${p.url}\n"${l.slice(0, 160)}"`,
            fix: "Aydınlatma bilgi vermektir, onay gerektirmez. Açık rıza gerekiyorsa ayrı bir kutuyla, aydınlatmadan bağımsız alın.",
            law: "KVKK m.5, m.10; Açık Rıza Rehberi" });
        }
      }
      const linksPolicy = form.querySelectorAll("a").some((a) => PRIVACY_LINK.test(norm(`${a.getAttribute("href") ?? ""} ${a.textContent}`)));
      const isLogin = inputs.some((i) => i.getAttribute("type") === "password") &&
        !inputs.some((i) => i.getAttribute("type") === "tel" || /ad ?soyad|name|telefon|phone/.test(norm(`${i.getAttribute("name") ?? ""} ${i.getAttribute("placeholder") ?? ""}`)));
      if (!linksPolicy && !isLogin && !/aydinlatma|kisisel veri/.test(ft)) {
        add({ id: "form-no-notice", severity: "medium", title: "Kişisel veri toplayan formda aydınlatma metnine bağlantı yok", evidence: p.url,
          fix: "Formun altına, gönder düğmesinden önce görünen bir aydınlatma metni bağlantısı ekleyin.", law: "KVKK m.10" });
      }
      if (NEWSLETTER.test(ft) && !boxes.some((b) => COMMERCIAL_CONSENT.test(labelOf(b)))) {
        add({ id: "newsletter-no-consent", severity: "medium", title: "Bülten/kampanya formunda ayrı ticari ileti onayı yok", evidence: p.url,
          fix: "Ticari ileti göndermek için ayrı, boş gelen bir onay kutusu kullanın ve onayları İYS'ye kaydedin. Alıcı tacir/esnafsa ön onay aranmaz ama ret hakkı yine gerekir.",
          law: "6563 m.6, Ticari İletişim ve Ticari Elektronik İletiler Yönetmeliği" });
      }
    }
  }
  return out;
}

export function checkThirdParties(site: Site): Finding[] {
  const out: Finding[] = [];
  const origin = new URL(site.home.url).hostname.replace(/^www\./, "");
  const hosts = new Set<string>();
  let gfonts = "";
  for (const p of site.pages) {
    for (const el of root(p).querySelectorAll("script[src], link[href], iframe[src], img[src]")) {
      const raw = el.getAttribute("src") ?? el.getAttribute("href") ?? "";
      let h: string;
      try { h = new URL(raw, p.url).hostname; } catch { continue; }
      if (!h || h.replace(/^www\./, "").endsWith(origin)) continue;
      if (el.tagName === "LINK" && !/stylesheet|preload|preconnect|icon/.test(el.getAttribute("rel") ?? "")) continue;
      hosts.add(h);
      if (/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(h) && !gfonts) gfonts = p.url;
    }
  }
  if (gfonts) {
    out.push({ id: "google-fonts-remote", severity: "low", title: "Google Fonts doğrudan Google sunucularından yükleniyor", evidence: gfonts,
      fix: "Fontları kendi sunucunuzdan servis edin; aksi halde her ziyaretçinin IP adresi yurt dışına gider.",
      law: "KVKK m.9 (yurt dışına aktarım)" });
  }
  if (hosts.size) {
    out.push({ id: "third-party-inventory", severity: "info", title: `${hosts.size} dış alan adından kaynak yükleniyor`, evidence: [...hosts].sort().join("\n"),
      fix: "Ziyaretçi verisi (en az IP adresi) bu sağlayıcılara gider. Yurt dışındakiler için aydınlatma metninde aktarımı belirtin ve m.9'daki aktarım şartını (standart sözleşme + Kurul'a bildirim) değerlendirin.",
      law: "KVKK m.9, m.10" });
  }
  return out;
}

const SHOP = /sepete ekle|sepetim|add to cart|satin al|odeme yap/;

export function checkEcommerce(site: Site): Finding[] {
  const all = site.pages.map((p) => ({ p, r: root(p) }));
  if (!site.rendered || !all.some(({ r }) => SHOP.test(text(r)))) return [];
  const links = all.flatMap(({ r }) => r.querySelectorAll("a").map((a) => norm(`${a.getAttribute("href") ?? ""} ${a.textContent}`)));
  const out: Finding[] = [];
  const need: [string, RegExp, string][] = [
    ["Mesafeli satış sözleşmesi", /mesafeli/, "6502 m.48, Mesafeli Sözleşmeler Yönetmeliği"],
    ["Ön bilgilendirme formu", /on bilgilendirme/, "Mesafeli Sözleşmeler Yönetmeliği m.5"],
    ["İade / cayma hakkı koşulları", /iade|cayma/, "6502 m.48, Mesafeli Sözleşmeler Yönetmeliği m.9"],
  ];
  const missing = need.filter(([, re]) => !links.some((l) => re.test(l)));
  if (missing.length) {
    out.push({ id: "ecommerce-docs-missing", severity: "low", title: `Satış yapan sitede bulunamayan belgeler: ${missing.map(([n]) => n).join(", ")}`,
      evidence: "Sepet/satın alma ifadesi bulundu; bu belgelere bağlantı bulunamadı (ödeme adımında olabilir, elle kontrol edin).",
      fix: "Belgeleri footer'dan ve ödeme adımından erişilebilir yapın; ödeme öncesi onay alın.", law: missing.map(([, , l]) => l).join("; ") });
  }
  const home = text(root(site.home));
  const contact = [/@|mailto:/.test(site.home.html) || /e-?posta/.test(home), /tel:|\+90|0 ?\(?[2-5]\d\d/.test(site.home.html), /mersis/.test(home)];
  if (contact.filter(Boolean).length < 3) {
    out.push({ id: "seller-info-missing", severity: "low", title: "Satıcı bilgileri ana sayfada eksik görünüyor (e-posta, telefon, MERSİS no)", evidence: site.home.url,
      fix: "Unvan, adres, telefon, e-posta ve MERSİS numarasını kolay erişilebilir bir yerde (footer) gösterin.", law: "6563 m.3, Elektronik Ticarette Hizmet Sağlayıcı ve Aracı Hizmet Sağlayıcılar Hakkında Yönetmelik" });
  }
  out.push({ id: "etbis-check", severity: "info", title: "Satış yapan site: ETBİS kaydı değerlendirilmeli", evidence: "Sepet/satın alma ifadesi bulundu.",
    fix: "Elektronik ticaret yapan hizmet sağlayıcıların ETBİS'e kayıt yükümlülüğü var; dışarıdan doğrulanamaz.", law: "6563 sayılı Kanun ve ETBİS düzenlemeleri" });
  return out;
}

export function runChecks(site: Site): Finding[] {
  return [checkTrackers, checkCookies, checkPrivacy, checkForms, checkThirdParties, checkEcommerce]
    .flatMap((c) => c(site))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}
