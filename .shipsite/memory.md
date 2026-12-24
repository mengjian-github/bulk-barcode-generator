# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-21 · Keep this site's free local batch export, its progress protection with failure retry, and the existing limits and benefits unchanged while making only the incremental ISBN-mode fixes. — owner's words: "保留本机免费批量导出、故障重试的进度保护、已有上限和权益。" — examples, not rules: 双宽验证 CTA、正反例与 ZIP/PDF; 沿现有安全、版本和质量检查自动发布; 仅做上述增量，保留已有增长、登录、支付、价格、数据和业务逻辑，不改后台、部署或统计 — why: The operator explicitly scoped the round to an increment that preserves those existing assets. (from owner)

## Never do
_(none yet)_

## Product decisions
- 2026-12-14 · 首页免费额度固定为每批 100 行、每月 20 批、本机 3 个预设；签名始终是贯穿校验、预览与导出的黄色原始行号脊。 — why: 冻结文案与站点事实要求全站同一数值；逐行可追溯和原顺序导出是本站相对普通批量条码工具的核心差异。 (from run_520cea71-48f-design)

## Open issues
- 2026-12-24 · QA keeps finding: commerce:google-sign-in: google_client_not_on_worker: the owner's Google sign-in client for this site is saved in Studio, but https://bulk-barcode-generator-preview.xjtumj.workers.dev reports that sign- — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_d8faf1f0-bbc-infra-qa)
- 2026-12-15 · QA keeps finding: route-1:jtbd-e2e-failed:generate:barcode.generate:capability_action_failed: observed error state — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_a97e8e17-7c5-infra-qa)
- 2026-12-15 · QA keeps finding: commerce:google-sign-in: the Google sign-in control is on the page but never visible to a visitor — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_9a0968cf-c0c-infra-qa)

## Lessons
_(none yet)_
