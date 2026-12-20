# X-code v2

Linux için **Çoklu AI Ajan Orkestrasyon Masaüstü Uygulaması** — cihazdaki tüm AI kodlama ajanlarını (`Antigravity / agy`, `Devin`, `OpenCode`, `Claude Code`, `Freebuff / Codebuff`, `Codex`, `Gemini CLI`, `Aider`, `Goose`) otomatik tanır; seçtiğin bir ajanı **Orkestra Şefi (Conductor)** yaparak diğer aktif AI'ları yönetmeni, **Toplu Görev (Broadcast)** veya **Paralel Arena** ile aynı anda birden fazla AI çalıştırmanı sağlar.

## Temel Özellikler

- **Protokol Öncelik Hiyerarşisi (`ACP → CLI Stream → MCP`):**
  1. **ACP (Agent Client Protocol — JSON-RPC 2.0):** `devin acp`, `opencode acp`, `claude-agent-acp`, `codex-acp` ile çift yönlü canlı akış ve araç olayları.
  2. **Yapılandırılmış CLI Akışı (`stream-json` / NDJSON):** `agy`, `claude`, `codebuff`, `aider` ve diğer CLI araçları.
  3. **MCP (Son Seçenek & Şef Köprüsü):** Yerleşik X-code MCP sunucusu ile Şef ajanların tüm aktif işçileri standart araç çağrılarıyla yönetmesi.
- **4 Çalışma Modu:**
  - **Orkestra (Şef):** Seçilen Şef AI görevi planlar, aktif yardımcı ajanlara dağıtır ve sonuçları birleştirir.
  - **Toplu Görev (Broadcast):** Tek istemi veya satır bazlı görev listesini aktif AI havuzuna paralel dağıtır.
  - **Paralel Arena:** Aynı istemi seçili tüm AI ajanlarında ayrı izole `git worktree` içinde paralel çalıştırıp diff/sonuçları yan yana karşılaştırır.
  - **Tekil Sohbet:** Seçili tek AI ile doğrudan iletişim.
- **Anlık Ajan Aç / Kapa & Rol Yönetimi:** İstediğin AI ajanını tek tıkla devre dışı bırakabilir, `Şef + İşçi`, `Sadece İşçi` veya `Sadece İnceleyici` olarak atayabilirsin.
- **Güvenli Keşif & Tek Tıkla CLI / ACP Kurulumu:** Electron GUI uygulamalarını (ör. `freebuff-desktop`) pencere açmadan ayırt eder; eksik CLI ve ACP köprülerini izole `~/.local/share/x-code/toolchains/` dizinine tek tıkla kurar ve günceller.
- **OS İzolasyonu & Otomatik Rollback:** Her işçi izole `git worktree` + Linux `bubblewrap` (`bwrap`) sandbox içinde çalışır; `.env*` ve `.agentignore` dosyaları gizlenir; birleştirme sonrası doğrulama başarısız olursa otomatik Git rollback uygulanır.
- **Otomatik Güncelleme:** Hem X-code masaüstü uygulaması (GitHub Releases) hem de kurulu AI CLI/ACP araçları için uygulama içi sürüm denetimi ve güncelleme.

## Gereksinimler

- Linux (`bubblewrap` / `bwrap` önerilir)
- Node.js `>= 22.13`
- `git`

## Kurulum ve Çalıştırma

```bash
npm install
npm run build
npm test
```

Masaüstü uygulamasını başlatmak için:

```bash
npm run start:desktop
```

Linux uygulama menüsüne (`.desktop`) ve `~/.local/bin/x-code` komutuna kurmak için:

```bash
npm run install:desktop
```

CLI komutları:

```bash
x-code                  # Masaüstü uygulamasını açar
x-code discover         # Cihazdaki AI ajanlarını ve protokollerini listeler
x-code toggle claude off # Belirli bir AI ajanını devre dışı bırakır
x-code mcp --project .  # Orkestra Şefi için MCP sunucusunu başlatır
```

## Lisans

GPL-3.0
