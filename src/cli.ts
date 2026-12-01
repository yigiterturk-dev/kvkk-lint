#!/usr/bin/env node
import { parseArgs } from "node:util";
import { crawl } from "./crawl.js";
import { runChecks, SEVERITY_RANK, type Severity } from "./checks.js";

const HELP = `kvkk-lint <url> [seçenekler]

Bir sitenin KVKK, çerez onayı, ticari ileti (İYS) ve e-ticaret bilgilendirme
eksiklerini dışarıdan tarar. Hukuki görüş değildir.

Seçenekler
  --pages <n>       en fazla taranacak sayfa (varsayılan 8)
  --json            sonucu JSON olarak yaz
  --fail-on <sev>   bu önemde ya da üstünde bulgu varsa çıkış kodu 1: high|medium|low
  -h, --help        bu yardım
`;

const LABEL: Record<Severity, string> = { high: "YÜKSEK", medium: "ORTA", low: "DÜŞÜK", info: "BİLGİ" };

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    pages: { type: "string", default: "8" },
    json: { type: "boolean", default: false },
    "fail-on": { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

let url = positionals[0];
if (values.help || !url) {
  process.stdout.write(HELP);
  process.exit(values.help ? 0 : 2);
}
if (!/^https?:\/\//.test(url)) url = `https://${url}`;
const failOn = values["fail-on"] as Severity | undefined;
if (failOn && !["high", "medium", "low"].includes(failOn)) {
  process.stderr.write("--fail-on şunlardan biri olmalı: high, medium, low\n");
  process.exit(2);
}

let site;
try {
  site = await crawl(url, Math.max(1, Number(values.pages) || 8));
} catch (e) {
  process.stderr.write(`hata: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(2);
}
const findings = runChecks(site);

if (values.json) {
  process.stdout.write(JSON.stringify({
    url: site.home.url,
    pages: site.pages.map((p) => p.url),
    privacyNotice: site.privacy?.url ?? null,
    cookiePolicy: site.cookiePolicy?.url ?? null,
    findings,
  }, null, 2) + "\n");
} else {
  const out = [`\n${site.home.url}  ·  ${site.pages.length} sayfa tarandı`];
  out.push(`  aydınlatma metni: ${site.privacy?.url ?? "bulunamadı"}`);
  out.push(`  çerez politikası: ${site.cookiePolicy?.url ?? "bulunamadı"}\n`);
  for (const f of findings) {
    out.push(`${LABEL[f.severity].padEnd(7)} ${f.title}`);
    for (const line of f.evidence.split("\n").slice(0, 5)) out.push(`        ${line.slice(0, 160)}`);
    out.push(`        düzeltme: ${f.fix}`);
    out.push(`        dayanak: ${f.law}\n`);
  }
  const n = (s: Severity) => findings.filter((f) => f.severity === s).length;
  out.push(`${n("high")} yüksek · ${n("medium")} orta · ${n("low")} düşük · ${n("info")} bilgi`);
  out.push("Otomatik ön tarama; hukuki görüş değildir. JavaScript ile sonradan yüklenen içerik görülmez.");
  process.stdout.write(out.join("\n") + "\n");
}

if (failOn && findings.some((f) => SEVERITY_RANK[f.severity] <= SEVERITY_RANK[failOn])) process.exit(1);
