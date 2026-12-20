import type { RiskLevel } from '@x-code/shared';

const HIGH_RISK_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /(^|\/)(auth|security|oauth|jwt|crypto)/i, reason: 'Kimlik doğrulama / güvenlik yolu' },
  { re: /(^|\/)migrations?\//i, reason: 'Veritabanı migrasyon dosyası' },
  { re: /^\.github\/workflows\//i, reason: 'CI/CD iş akışı değişikliği' },
  { re: /(^|\/)\.env/i, reason: 'Ortam değişkeni / gizli anahtar dosyası' },
  { re: /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock)$/i, reason: 'Bağımlılık kilit dosyası' },
  { re: /(^|\/)Dockerfile/i, reason: 'Konteyner / dağıtım yapılandırması' }
];

const MEDIUM_RISK_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /(^|\/)(package\.json|tsconfig.*\.json)$/i, reason: 'Proje paket / derleme yapılandırması' },
  { re: /(^|\/)config\//i, reason: 'Yapılandırma dizini' }
];

export function assessPatchRisk(
  filesChanged: string[],
  diff: string
): { riskLevel: RiskLevel; riskReasons: string[] } {
  const reasons = new Set<string>();
  let level: RiskLevel = 'low';

  for (const file of filesChanged) {
    for (const rule of HIGH_RISK_PATTERNS) {
      if (rule.re.test(file)) {
        level = 'high';
        reasons.add(`${rule.reason}: ${file}`);
      }
    }
    if (level !== 'high') {
      for (const rule of MEDIUM_RISK_PATTERNS) {
        if (rule.re.test(file)) {
          level = 'medium';
          reasons.add(`${rule.reason}: ${file}`);
        }
      }
    }
  }

  const changedLines = diff
    .split('\n')
    .filter((l) => (l.startsWith('+') && !l.startsWith('+++')) || (l.startsWith('-') && !l.startsWith('---')))
    .length;

  if (changedLines > 500) {
    level = 'high';
    reasons.add(`Büyük yama boyutu (${changedLines} satır)`);
  } else if (changedLines > 150 && level === 'low') {
    level = 'medium';
    reasons.add(`Orta yama boyutu (${changedLines} satır)`);
  }

  return {
    riskLevel: level,
    riskReasons: Array.from(reasons)
  };
}
