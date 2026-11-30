// Dev-only model-pack viewer: load the user's local pack, preview each slot in 3D, play its clips,
// show sockets, warn about missing bone maps / over-budget models, and reload without restarting.
// The app ships no models — this previews only what the user installed locally (assets/user-models/
// or the installed app's userData/mods/models/). See docs/MODEL_PACKS.md.
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { loadUserPack, fetchPackFile, summarizeSlot, downscaleTextures, PACK_BUDGET, type LoadedPackManifest } from './matchday/model-pack-source.ts';
import { loadCharacter, loadWeapon, loadFirstPerson, loadProp, PackCharacter, PackWeapon, PackFirstPerson, PackProp } from './matchday/model-pack-loader.ts';
import { selectAnimState } from './matchday/models.ts';

type SlotKind = 'characters' | 'firstPerson' | 'weapons' | 'props';
interface SlotRef { kind: SlotKind; key: string; file: string }

const KIND_LABEL: Record<SlotKind, string> = { characters: '3인칭 캐릭터', firstPerson: '1인칭 팔', weapons: '무기', props: '스파이크/스킬' };

export function ModelPackViewer() {
  const [data, setData] = useState<LoadedPackManifest | null>(null);
  const [sel, setSel] = useState<SlotRef | null>(null);
  const [quality, setQuality] = useState<'medium' | 'high'>('high');
  const [status, setStatus] = useState('팩을 불러오는 중…');

  const reload = (fresh: boolean) => {
    setStatus(fresh ? '다시 불러오는 중…' : '팩을 불러오는 중…');
    loadUserPack(fresh).then((d) => {
      setData(d);
      const count = Object.keys(d.pack.characters).length + Object.keys(d.pack.firstPerson).length + Object.keys(d.pack.weapons).length + Object.keys(d.pack.props).length;
      setStatus(count ? `"${d.pack.name}" — 슬롯 ${count}개` : '설치된 모델 팩이 없습니다. assets/user-models/ (또는 설치본의 userData/mods/models/)에 pack.json과 glTF를 넣으세요. (앱 기본은 오리지널 모델)');
    });
  };
  useEffect(() => reload(false), []);

  const slots = useMemo<SlotRef[]>(() => {
    if (!data) return [];
    const out: SlotRef[] = [];
    for (const [key, s] of Object.entries(data.pack.characters)) out.push({ kind: 'characters', key, file: s.file });
    for (const [key, s] of Object.entries(data.pack.firstPerson)) out.push({ kind: 'firstPerson', key, file: s.file });
    for (const [key, s] of Object.entries(data.pack.weapons)) out.push({ kind: 'weapons', key, file: s.file });
    for (const [key, s] of Object.entries(data.pack.props)) out.push({ kind: 'props', key, file: s.file });
    return out;
  }, [data]);

  const fatal = data?.issues.filter((i) => i.fatal) ?? [];
  const warns = data?.issues.filter((i) => !i.fatal) ?? [];

  return (
    <section className="dev-packviewer pad" data-testid="model-pack-viewer">
      <div className="attr-grouplabel">모델 팩 뷰어 <span className="muted small">로컬 전용 · 저장소에 커밋되지 않음</span></div>
      <div className="row small" style={{ gap: 8, alignItems: 'center', margin: '6px 0' }}>
        <button className="fog-demo" data-testid="pack-reload" onClick={() => reload(true)}>다시 불러오기</button>
        <label>품질 예산:&nbsp;
          <select value={quality} onChange={(e) => setQuality(e.target.value as 'medium' | 'high')}>
            <option value="high">고 ({PACK_BUDGET.high.tris.toLocaleString()} tris / {PACK_BUDGET.high.texPx}px)</option>
            <option value="medium">중 ({PACK_BUDGET.medium.tris.toLocaleString()} tris / {PACK_BUDGET.medium.texPx}px)</option>
          </select>
        </label>
        <span className="muted">{status}</span>
      </div>
      {fatal.length > 0 && <ul className="small" style={{ color: '#e8716b' }}>{fatal.map((i, n) => <li key={n}>⛔ {i.message}</li>)}</ul>}
      {warns.length > 0 && <ul className="small" style={{ color: '#e3b23c' }}>{warns.map((i, n) => <li key={n}>⚠ {i.message}</li>)}</ul>}
      <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
        <ul className="small" style={{ minWidth: 220, listStyle: 'none', padding: 0 }}>
          {slots.length === 0 && <li className="muted">— 슬롯 없음 —</li>}
          {slots.map((s) => (
            <li key={`${s.kind}:${s.key}`}>
              <button className={`nav-item ${sel && sel.kind === s.kind && sel.key === s.key ? 'on' : ''}`} style={{ width: '100%', textAlign: 'left' }}
                data-testid={`pack-slot-${s.kind}-${s.key}`} onClick={() => setSel(s)}>
                <b>{s.key}</b> <span className="muted">· {KIND_LABEL[s.kind]}</span><br /><span className="muted small">{s.file}</span>
              </button>
            </li>
          ))}
        </ul>
        {sel && data ? <SlotPreview key={`${sel.kind}:${sel.key}:${quality}`} pack={data.pack} sel={sel} quality={quality} /> : <div className="muted small" style={{ padding: 12 }}>왼쪽에서 슬롯을 선택해 미리 보세요.</div>}
      </div>
    </section>
  );
}

function SlotPreview({ pack, sel, quality }: { pack: LoadedPackManifest['pack']; sel: SlotRef; quality: 'medium' | 'high' }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState<string>('로딩…');
  const [clipNames, setClipNames] = useState<string[]>([]);
  const [warns, setWarns] = useState<string[]>([]);
  const stateRef = useRef<{ dispose?: () => void; clip?: string }>({});

  useEffect(() => {
    let alive = true;
    const mount = mountRef.current!;
    const W = 420, H = 360;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(1.5, globalThis.devicePixelRatio || 1));
    renderer.setSize(W, H);
    mount.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xdcecff, 0x20242c, 1.4));
    const key = new THREE.DirectionalLight(0xffe7cc, 1.8); key.position.set(2, 4, 3); scene.add(key);
    const grid = new THREE.GridHelper(4, 8, 0x3a4350, 0x262c35); scene.add(grid);
    const camera = new THREE.PerspectiveCamera(45, W / H, 0.01, 100);
    camera.position.set(2.2, 1.6, 2.6); camera.lookAt(0, 1, 0);

    const pivot = new THREE.Group(); scene.add(pivot);
    let raf = 0; let dragging = false; let yaw = 0; let lastX = 0;
    const onDown = (e: PointerEvent) => { dragging = true; lastX = e.clientX; };
    const onMove = (e: PointerEvent) => { if (dragging) { yaw += (e.clientX - lastX) * 0.01; lastX = e.clientX; } };
    const onUp = () => { dragging = false; };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);

    let anim: ((tMs: number) => void) | null = null;
    const socketMarker = (obj: THREE.Object3D | null, color: number) => { if (obj) { const a = new THREE.AxesHelper(0.25); obj.add(a); (a.material as THREE.Material & { depthTest: boolean }).depthTest = false; } };

    (async () => {
      const buf = await fetchPackFile(sel.file);
      if (!alive) return;
      if (!buf) { setInfo(`파일을 읽을 수 없습니다: ${sel.file}`); return; }
      try {
        let root: THREE.Object3D | null = null; let summaryRoot: THREE.Object3D | null = null; const w: string[] = [];
        if (sel.kind === 'characters') {
          const ch = await loadCharacter(buf, pack.characters[sel.key]!);
          if (!ch) throw new Error('character load failed');
          root = ch.root; summaryRoot = ch.root;
          socketMarker(ch.weaponSocket, 0x3fd0ff);
          const names = ['idle', 'walk', 'run', 'crouch', 'aim', 'shoot', 'reload', 'plant', 'defuse', 'death'].filter((c) => !ch.missingClips.includes(c as never));
          setClipNames(names);
          anim = (tMs) => ch.animate(selectAnimState(clipToState(stateRef.current.clip ?? 'idle', tMs)), tMs);
          if (ch.missingClips.length) w.push(`누락 클립: ${ch.missingClips.join(', ')} → 해당 상태는 절차적 포즈로 폴백`);
          if (ch.missingBones.length) w.push(`누락 본 매핑: ${ch.missingBones.join(', ')}`);
          stateRef.current.dispose = () => ch.dispose();
        } else if (sel.kind === 'weapons') {
          const wp = await loadWeapon(buf, pack.weapons[sel.key]!);
          if (!wp) throw new Error('weapon load failed');
          root = wp.tpMount; summaryRoot = wp.tpMount; socketMarker(wp.muzzle, 0xffb060);
          anim = (tMs) => wp.update(selectAnimState({ tMs, alive: true, shotsMs: [Math.floor(tMs / 1200) * 1200] }), tMs);
          if (wp.missingClips.length) w.push(`누락 클립: ${wp.missingClips.join(', ')}`);
          stateRef.current.dispose = () => wp.dispose();
        } else if (sel.kind === 'firstPerson') {
          const fp = await loadFirstPerson(buf, pack.firstPerson[sel.key]!);
          if (!fp) throw new Error('fp load failed'); root = fp.root; summaryRoot = fp.root; socketMarker(fp.weaponBone, 0x3fd0ff);
          anim = (tMs) => fp.update(16);
          stateRef.current.dispose = () => fp.dispose();
        } else {
          const pr = await loadProp(buf, pack.props[sel.key]!);
          if (!pr) throw new Error('prop load failed'); root = pr.root; summaryRoot = pr.root;
          stateRef.current.dispose = () => pr.dispose();
        }
        if (!alive || !root || !summaryRoot) return;
        if (quality === 'medium' || summarizeSlot(summaryRoot, quality).maxTexPx > PACK_BUDGET[quality].texPx) {
          const n = downscaleTextures(summaryRoot, PACK_BUDGET[quality].texPx);
          if (n) w.push(`텍스처 ${n}개를 ${PACK_BUDGET[quality].texPx}px로 자동 축소(중 품질)`);
        }
        pivot.add(root);
        const sum = summarizeSlot(summaryRoot, quality);
        setWarns([...w, ...sum.warnings]);
        setInfo(`삼각형 ${sum.tris.toLocaleString()} · 텍스처 ${sum.textures}장(최대 ${sum.maxTexPx}px) · 예상 메모리 ${(sum.estBytes / 1048576).toFixed(1)} MB`);
      } catch (e) { setInfo(`로드 실패: ${String((e as Error).message)}`); }
    })();

    const loop = (tMs: number) => { if (!alive) return; if (!dragging) yaw += 0.004; pivot.rotation.y = yaw; anim?.(tMs); renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);

    return () => {
      alive = false; cancelAnimationFrame(raf);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp);
      stateRef.current.dispose?.(); renderer.dispose(); renderer.domElement.remove();
    };
  }, [pack, sel, quality]);

  return (
    <div>
      <div ref={mountRef} style={{ width: 420, height: 360, background: '#0b131b', borderRadius: 6 }} data-testid="pack-preview-canvas" />
      <div className="small muted" style={{ marginTop: 6 }}>{info}</div>
      {clipNames.length > 0 && (
        <div className="small" style={{ marginTop: 4 }}>클립:&nbsp;
          <select data-testid="pack-clip" onChange={(e) => { stateRef.current.clip = e.target.value; }}>
            {clipNames.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <span className="muted"> · 드래그로 회전 · 파란 축=무기 소켓 · 주황 축=총구</span>
        </div>
      )}
      {warns.length > 0 && <ul className="small" style={{ color: '#e3b23c', marginTop: 4 }}>{warns.map((x, n) => <li key={n}>⚠ {x}</li>)}</ul>}
    </div>
  );
}

/** Map a chosen clip name to an AnimInput that selectAnimState turns into that state. */
function clipToState(clip: string, tMs: number): Parameters<typeof selectAnimState>[0] {
  switch (clip) {
    case 'walk': return { tMs, alive: true, moving: true, moveMode: 'walk' };
    case 'run': return { tMs, alive: true, moving: true, moveMode: 'run' };
    case 'crouch': return { tMs, alive: true, crouched: true };
    case 'shoot': case 'aim': return { tMs, alive: true, shotsMs: [clip === 'shoot' ? tMs : tMs + 300] };
    case 'reload': return { tMs, alive: true, shotsMs: [tMs - 1100 - 400] };
    case 'plant': return { tMs, alive: true, plant: { startMs: tMs - 1000, endMs: tMs + 3000 } };
    case 'defuse': return { tMs, alive: true, defuse: { startMs: tMs - 1000, endMs: tMs + 3000 } };
    case 'death': return { tMs, alive: false };
    default: return { tMs, alive: true };
  }
}
