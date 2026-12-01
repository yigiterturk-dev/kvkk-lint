import { parse } from "node-html-parser";
import { guardedFetch } from "./guard.js";
import { COOKIE_LINK, PRIVACY_PRIORITY, norm, type Page, type Site } from "./checks.js";

const UA = "kvkk-lint/0.1 (+https://github.com/yigiterturk-dev/kvkk-lint)";
// Formların ve satış akışının olduğu sayfalar önce taranır.
const INTERESTING = /iletisim|contact|kayit|register|uye|signup|sign-up|bulten|newsletter|sepet|cart|checkout|odeme|teklif|basvuru|randevu|giris|login/;

export async function fetchPage(url: string, timeoutMs = 10_000): Promise<Page | null> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await guardedFetch(url, { redirect: "follow", signal: ac.signal, headers: { "user-agent": UA, accept: "text/html" } });
    const type = res.headers.get("content-type") ?? "";
    const html = type.includes("html") ? await res.text() : "";
    return { url: res.url || url, status: res.status, setCookies: res.headers.getSetCookie?.() ?? [], html };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

function links(page: Page): { href: string; label: string }[] {
  const out: { href: string; label: string }[] = [];
  for (const a of parse(page.html).querySelectorAll("a[href]")) {
    try {
      const u = new URL(a.getAttribute("href")!, page.url);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      u.hash = "";
      out.push({ href: u.href, label: norm(`${decodeURIComponent(u.pathname)} ${a.textContent}`) });
    } catch { /* bozuk href */ }
  }
  return out;
}

export async function crawl(start: string, maxPages: number): Promise<Site> {
  const home = await fetchPage(start);
  if (!home || !home.html) throw new Error(`Site çekilemedi (zaman aşımı, ağ, HTML değil ya da özel adres): ${start}`);
  const host = new URL(home.url).host;
  const allLinks = links(home);
  const homeLinks = allLinks.filter((l) => new URL(l.href).host === host);

  // Politika sayfaları başka bir alan adında olabilir (ör. docs.ornek.com).
  const pick = (re: RegExp) => allLinks.find((l) => l.href !== home.url && re.test(l.label))?.href;
  const privacyUrl = PRIVACY_PRIORITY.map(pick).find(Boolean);
  const cookieUrl = pick(COOKIE_LINK);
  const candidates = [...new Set(homeLinks.filter((l) => INTERESTING.test(l.label)).map((l) => l.href))]
    .filter((u) => u !== home.url && u !== privacyUrl && u !== cookieUrl)
    .slice(0, Math.max(0, maxPages - 1));

  const [privacy, cookiePolicy, ...rest] = await Promise.all([
    privacyUrl ? fetchPage(privacyUrl) : null,
    cookieUrl && cookieUrl !== privacyUrl ? fetchPage(cookieUrl) : null,
    ...candidates.map((u) => fetchPage(u)),
  ]);
  const pages = [home, ...rest.filter((p): p is Page => !!p && !!p.html)];
  // Çerez politikası aydınlatma metniyle aynı sayfadaysa onu kullan.
  const cookieDoc = cookiePolicy ?? (privacy && cookieUrl === privacyUrl ? privacy : null);
  return { home, pages, privacy, cookiePolicy: cookieDoc, rendered: homeLinks.length >= 10 };
}
