// Waggle 디자인 토큰 — packages/ui/src/styles/tokens.css 에서 그대로 옮긴 값.
// 값을 여기서 바꾸지 않는다. 앱이 단일 출처다.
export const TOKENS = `
:root{
  color-scheme:light;
  --w-surface-base:#f8fafc; --w-surface-raised:#ffffff; --w-surface-sunken:#f1f5f9;
  --w-ink-primary:#0f172a; --w-ink-secondary:#475569; --w-ink-muted:#64748b;
  --w-border-subtle:#e2e8f0; --w-border:#e2e8f0; --w-border-strong:#cbd5e1;
  --w-accent:#f59e0b; --w-accent-foreground:#451a03; --w-accent-strong:#92400e;
  --w-accent-hover:#d97706; --w-accent-surface:#fef3c7;
  --w-ai-draft:#6d28d9; --w-ai-draft-surface:#f5f3ff; --w-ai-draft-border:#c4b5fd;
  --w-success:#15803d; --w-success-surface:#f0fdf4;
  --w-warning:#a16207; --w-warning-surface:#fefce8;
  --w-danger:#b91c1c; --w-danger-surface:#fef2f2; --w-danger-foreground:#ffffff;
  --w-running:#1d4ed8; --w-running-surface:#eff6ff;
  --w-doc-team:#0f766e; --w-doc-team-surface:#f0fdfa;
  --w-doc-personal:#57534e; --w-doc-personal-surface:#f5f5f4;
  --w-solid-neutral:#cbd5e1;
  --w-canvas:var(--w-surface-base); --w-panel:var(--w-surface-sunken);
  --w-card:var(--w-surface-raised); --w-inset:#e2e8f0;
}
.dark{
  color-scheme:dark;
  --w-surface-base:#0f172a; --w-surface-raised:#1e293b; --w-surface-sunken:#020617;
  --w-ink-primary:#f1f5f9; --w-ink-secondary:#cbd5e1; --w-ink-muted:#94a3b8;
  --w-border-subtle:#1e293b; --w-border:#334155; --w-border-strong:#475569;
  --w-accent:#fbbf24; --w-accent-foreground:#451a03; --w-accent-strong:#fcd34d;
  --w-accent-hover:#fcd34d; --w-accent-surface:#451a03;
  --w-ai-draft:#c4b5fd; --w-ai-draft-surface:#2e1065; --w-ai-draft-border:#6d28d9;
  --w-success:#4ade80; --w-success-surface:#052e16;
  --w-warning:#facc15; --w-warning-surface:#422006;
  --w-danger:#fca5a5; --w-danger-surface:#450a0a; --w-danger-foreground:#450a0a;
  --w-running:#93c5fd; --w-running-surface:#172554;
  --w-doc-team:#5eead4; --w-doc-team-surface:#042f2e;
  --w-doc-personal:#d6d3d1; --w-doc-personal-surface:#292524;
  --w-solid-neutral:#334155;
  --w-canvas:var(--w-surface-base); --w-panel:var(--w-surface-sunken);
  --w-card:var(--w-surface-raised); --w-inset:#334155;
}
*{box-sizing:border-box;border-color:var(--w-border-subtle)}
body{margin:0}
a{color:var(--w-accent-strong);text-decoration:none}
a:hover{color:var(--w-accent-hover)}
.app{
  width:1440px;height:900px;display:flex;overflow:hidden;
  background:var(--w-canvas);color:var(--w-ink-primary);
  font-family:'Pretendard Variable',Pretendard,-apple-system,'Segoe UI',sans-serif;
  font-size:14px;line-height:1.6;font-feature-settings:'tnum' 1;
  -webkit-font-smoothing:antialiased;
}
.mono{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,monospace}
/* 타이포 램프 — tokens.css @theme 의 rem 값을 px 로 확정 */
.t-display{font-size:24px;line-height:1.3;letter-spacing:-0.015em;font-weight:700}
.t-heading{font-size:18px;line-height:1.4;font-weight:600}
.t-heading-sm{font-size:15px;line-height:1.45;font-weight:600}
.t-body{font-size:14px;line-height:1.6}
.t-body-sm{font-size:13px;line-height:1.5}
.t-label{font-size:12px;line-height:1.4;letter-spacing:0.02em;font-weight:500}
.t-caption{font-size:12px;line-height:1.4}
.t-mono{font-size:13px;line-height:1.6}
.t-mono-sm{font-size:11px;line-height:1.4}
/* Tailwind 기본 크기 — 화면 코드가 쓰는 그대로 */
.t-xs{font-size:12px;line-height:16px}
.t-sm{font-size:14px;line-height:20px}
.t-lg{font-size:18px;line-height:28px}
.t-xl{font-size:20px;line-height:28px}
/* 좌측 레일 */
.rail{width:56px;flex:none;display:flex;flex-direction:column;
  border-right:1px solid var(--w-border);background:var(--w-panel)}
.rail-grp{display:flex;flex-direction:column;align-items:center;gap:4px;padding:8px 0}
.rail-grp.sep{border-bottom:1px solid var(--w-border)}
.rail-btn{width:40px;height:40px;display:flex;align-items:center;justify-content:center;
  border-radius:10px;color:var(--w-ink-muted)}
.rail-btn.on{background:var(--w-accent);color:var(--w-accent-foreground)}
/* 상단바 */
.top{height:48px;flex:none;display:flex;align-items:center;gap:8px;
  border-bottom:1px solid var(--w-border);background:var(--w-panel);padding:0 16px}
.team{font-size:12px;line-height:1.4;font-weight:600;text-transform:uppercase;
  letter-spacing:0.08em;color:var(--w-ink-muted)}
.who{display:flex;align-items:center;gap:8px;border-radius:9999px;
  background:var(--w-inset);padding:4px 12px 4px 4px}
.who-av{width:20px;height:20px;flex:none;display:flex;align-items:center;justify-content:center;
  border-radius:9999px;background:var(--w-accent);font-size:10px;font-weight:600;
  color:var(--w-accent-foreground)}
/* 공통 조각 */
.grow{flex:1}
.surface{display:flex;min-height:0;flex:1;flex-direction:column;overflow:hidden}
.card{border:1px solid var(--w-border);background:var(--w-card);border-radius:10px}
.sec-h{display:flex;align-items:center;gap:8px}
.sec-h h2{margin:0;font-size:12px;line-height:1.4;font-weight:600;text-transform:uppercase;
  letter-spacing:0.06em;color:var(--w-ink-muted)}
.rule{height:1px;flex:1;background:var(--w-border-subtle)}
.btn-accent{border-radius:6px;background:var(--w-accent);color:var(--w-accent-foreground);
  font-weight:500;border:none}
.btn-line{border-radius:6px;border:1px solid var(--w-border);color:var(--w-ink-muted);
  background:transparent}
.field{width:100%;border-radius:6px;border:1px solid var(--w-border);
  background:var(--w-inset);color:var(--w-ink-primary);padding:8px 12px;font-size:14px}
.pill{display:inline-flex;align-items:center;white-space:nowrap;border-radius:9999px;
  padding:2px 8px;font-size:12px;line-height:1.4;font-weight:500}
.tag{display:inline-flex;align-items:center;border-radius:4px;padding:2px 6px;
  font-size:12px;line-height:1.4;font-weight:500}
`
