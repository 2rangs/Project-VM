// Import wizard (dev tools): drag-drop or pick glTF/GLB files, auto-detect what each one is (full-body
// 3rd-person character / first-person arms / weapon / ability prop), auto-map bones + clips by rig
// convention, preview in 3D, let the user fix the mapping and pick a slot target (요원별 cs/fp, 무기
// 클래스, 요원별 스킬), then write pack.json — applied without an app restart via the existing reload path.
// The app ships / downloads NOTHING; this only persists files the user themselves selected. All Korean.
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { bridge } from '../platform.ts';
import {
  gltfJsonFromBuffer, summarizeGltf, proposeImport, hintFromFileName, materialNamesOf, buildPackJson, buildSlot, isSubjectResolved,
  type ImportKind, type ImportProposal, type ImportEntry, type AbilityResolve,
} from './matchday/pack-import.ts';
import {
  validatePack, CHAR_BONES, CHAR_CLIPS, FP_CLIPS, WEAPON_CLIPS, HUMANOID_BONES, humanoidIsDrivable,
  type Axis, type CharBone, type HumanoidBone, type CharacterSlot,
} from './matchday/model-packs.ts';
import { agentTargets, weaponTargets, propTargets, AGENTS } from './matchday/pack-targets.ts';
import { loadRecentComps } from '../matchday/recent-comps.ts';
import { abilitySubjectForName } from './matchday/ability-data-bundle.ts';
import { loadCharacter, loadWeapon, loadFirstPerson, loadProp, parsePackGltf, orientCharacter, setPackTextureFetcher } from './matchday/model-pack-loader.ts';
import { buildMaterialTable, IMAGE_EXT, type MaterialTable, type SlotFixups, type HeldTable, type WeaponTiming, sidecarTextureRefs, sidecarFixups, sidecarHeld, sidecarTiming, normalizeRelPath } from './matchday/pack-materials.ts';
import { fetchPackFile } from './matchday/model-pack-source.ts';
import { summarizeSlot, downscaleTextures, PACK_BUDGET, loadUserPack } from './matchday/model-pack-source.ts';
import { HumanoidRetarget, bakeClips } from './matchday/pack-retarget.ts';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { selectAnimState } from './matchday/models.ts';

const KIND_LABEL: Record<ImportKind, string> = { character: '전신 3인칭 캐릭터 (cs)', firstPerson: '1인칭 팔 (fp)', weapon: '무기', prop: '스킬/프롭', animation: '애니메이션(동작 전용)' };
const KIND_ORDER: ImportKind[] = ['character', 'firstPerson', 'weapon', 'prop', 'animation'];
const KIND_SHORT: Record<ImportKind, string> = { character: '전신', firstPerson: '1인칭', weapon: '무기', prop: '스킬', animation: '애니메이션' };
/** The ability resolver the hint uses to map a skill-model folder ("owl-drone") to "<agent>:<kind>". */
const ABILITY_RESOLVE: AbilityResolve = (name) => abilitySubjectForName(name);
const AXES: Axis[] = ['+x', '-x', '+y', '-y', '+z', '-z'];
const BONE_LABEL: Record<CharBone, string> = { hips: '엉덩이(hips)', spine: '척추(spine)', head: '머리(head)', handR: '오른손(handR)', handL: '왼손(handL)', weaponSocket: '무기 소켓(weaponSocket)' };
const HUMANOID_LABEL: Record<HumanoidBone, string> = {
  hips: '골반', spine: '척추1', chest: '척추2/가슴', neck: '목', head: '머리',
  shoulderL: '왼어깨', upperArmL: '왼상완', foreArmL: '왼전완', handL: '왼손',
  shoulderR: '오른어깨', upperArmR: '오른상완', foreArmR: '오른전완', handR: '오른손',
  thighL: '왼대퇴', calfL: '왼종아리', footL: '왼발', thighR: '오른대퇴', calfR: '오른종아리', footR: '오른발',
};

let uid = 0;
interface WizardItem {
  id: number;
  name: string;            // original file name
  file: string;            // saved path, relative to the pack folder
  buf: ArrayBuffer;        // kept in memory for previews
  proposal: ImportProposal;
  // editable state
  kind: ImportKind;
  key: string;
  scale: number;
  forwardAxis: Axis;
  originY: number;
  fov: number;
  camOffset: [number, number, number];
  bones: Partial<Record<CharBone, string>>;
  humanoid: Partial<Record<HumanoidBone, string>>;
  weaponBone: string;
  clips: Record<string, string>;
  muzzle: [number, number, number];
  /** animation items only: which rig the clips drive ('fp' arms or 'weapon' gun). */
  animTarget: 'fp' | 'weapon';
  /** sidecar textures (<name>.materials.json + textures/) bound to this model's materials */
  materials?: MaterialTable;
  /** sidecar fixups: loose parts hung on bones (magazine, sight), helper materials hidden */
  fixups?: SlotFixups;
  /** first-person rigs: how each weapon is held (bone + rotation), from the sidecar */
  held?: HeldTable;
  /** weapons: real equip / reload / fire timing, from the sidecar */
  timing?: WeaponTiming;
  texNote?: string;
  saveError?: string;
  optNote?: string;
  bakeNote?: string;
}

/** Sanitise a dropped file name into a pack-relative path under imported/ (matches the main PACK_FILE rule). */
function safeImportPath(name: string, taken: Set<string>): string {
  const ext = /\.gltf$/i.test(name) ? 'gltf' : 'glb';
  let base = name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'model';
  let p = `imported/${base}.${ext}`;
  let n = 1;
  while (taken.has(p)) p = `imported/${base}_${n++}.${ext}`;
  taken.add(p);
  return p;
}

function itemFromProposal(name: string, file: string, buf: ArrayBuffer, proposal: ImportProposal, kind: ImportKind): WizardItem {
  return {
    id: ++uid, name, file, buf, proposal, kind,
    // unresolved subject (no agent/gun/ability found) → leave the key empty ("미지정 · 저장 안 함") so a
    // stray model never lands in a generic default slot; the user picks a target from the dropdown.
    key: proposal.resolved ? proposal.suggestedKey : '',
    scale: proposal.scale, forwardAxis: proposal.forwardAxis, originY: proposal.originY,
    fov: 70, camOffset: [0, -0.1, -0.3],
    bones: { ...proposal.bones }, humanoid: { ...proposal.humanoid }, weaponBone: proposal.weaponBone ?? '',
    clips: { ...proposal.clips }, muzzle: proposal.muzzle, animTarget: proposal.animTarget,
  };
}

function entryOf(it: WizardItem): ImportEntry {
  return {
    kind: it.kind, key: it.key, file: it.file,
    scale: it.scale, forwardAxis: it.forwardAxis, originY: it.originY,
    bones: it.bones, humanoid: it.kind === 'character' ? it.humanoid : undefined, weaponBone: it.weaponBone || undefined,
    camOffset: it.camOffset, fov: it.fov, clips: it.clips, muzzle: it.muzzle,
    materials: it.materials, fixups: it.fixups, held: it.kind === 'firstPerson' ? it.held : undefined, timing: it.kind === 'weapon' ? it.timing : undefined, animTarget: it.kind === 'animation' ? it.animTarget : undefined,
  };
}

/** Whether an item is "미지정": no key chosen, so it will not be saved. */
const isUnassigned = (it: WizardItem): boolean => !it.key;

/** A dropped file with its path relative to what was dropped ("yoru/textures/T_Body_D.png"). */
interface Dropped { readonly file: File; readonly rel: string }

/** Walk a drop: folders are read recursively (webkitGetAsEntry), plain files keep their own name. */
async function collectDropped(dt: DataTransfer): Promise<Dropped[]> {
  const out: Dropped[] = [];
  const entries = Array.from(dt.items ?? []).map((i) => (i as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.() ?? null);
  if (!entries.some(Boolean)) return Array.from(dt.files).map((f) => ({ file: f, rel: f.name }));
  const walk = async (e: FileSystemEntry, prefix: string): Promise<void> => {
    if (e.isFile) {
      const f = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      out.push({ file: f, rel: prefix + e.name });
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const c of batch) await walk(c, `${prefix}${e.name}/`);
      }
    }
  };
  for (const e of entries) if (e) await walk(e, '');
  return out;
}
const dirOf = (rel: string): string => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const stemOf = (name: string): string => name.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
const safeSeg = (s: string): string => s.replace(/[^\w.-]+/g, '_').replace(/^[_.]+|_+$/g, '').slice(0, 56) || 'file';

/** For one model: its sidecar materials JSON and texture images from the same folder (and below). */
function sidecarsOf(model: Dropped, all: readonly Dropped[]): { json: Dropped | null; textures: Dropped[] } {
  const dir = dirOf(model.rel), st = stemOf(model.rel).toLowerCase();
  const inDir = all.filter((d) => dirOf(d.rel) === dir);
  const modelsHere = inDir.filter((d) => /\.(glb|gltf)$/i.test(d.rel)).length;
  const jsons = inDir.filter((d) => /\.json$/i.test(d.rel));
  const json = jsons.find((d) => d.file.name.toLowerCase().startsWith(st + '.')) ?? (modelsHere === 1 ? jsons.find((d) => /material/i.test(d.file.name)) ?? null : null);
  const under = (d: Dropped) => (dir ? d.rel.startsWith(dir + '/') : true);
  // images lying loose in a parent folder are shared by the models below it (agents/eye_df.png)
  const ancestors = new Set<string>(); for (let p = dir; p.includes('/'); ) { p = p.slice(0, p.lastIndexOf('/')); ancestors.add(p); }
  const shared = (d: Dropped) => dir !== '' && ancestors.has(dirOf(d.rel));
  const textures = all.filter((d) => IMAGE_EXT.test(d.rel) && (under(d) || shared(d)));
  return { json, textures };
}

export function ModelImportWizard({ onApplied }: { onApplied?: () => void }) {
  // ★ targets: the agents of the current / most recently selected match comp (recent-comps.ts), so the
  // grid and per-agent skill targets surface the agents actually in play — not the old fixed five.
  const live = useMemo(() => loadRecentComps(), []);
  const [items, setItems] = useState<WizardItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  // folder picker: the OS file dialog only selects folders with webkitdirectory (not a typed React prop)
  useEffect(() => { const el = dirRef.current; if (el) { el.setAttribute('webkitdirectory', ''); el.setAttribute('directory', ''); } }, []);

  const update = (id: number, patch: Partial<WizardItem>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const remove = (id: number) => setItems((xs) => xs.filter((x) => x.id !== id));

  async function addFiles(files: FileList | File[] | Dropped[]) {
    setBusy(true); setSaved(null);
    setPackTextureFetcher(fetchPackFile);
    const taken = new Set(items.map((i) => i.file));
    const added: WizardItem[] = [];
    const all: Dropped[] = Array.from(files as ArrayLike<File | Dropped>).map((x) => ('rel' in x ? x : { file: x, rel: (x as File & { webkitRelativePath?: string }).webkitRelativePath || x.name }));
    const list = all.filter((d) => /\.(glb|gltf)$/i.test(d.rel));
    if (!list.length) { setStatus('glb/gltf 파일(또는 그 파일이 든 폴더)을 넣어 주세요.'); setBusy(false); return; }
    for (const d of list) {
      const f = d.file;
      setStatus(`${f.name} 분석 중…`);
      try {
        const buf = await f.arrayBuffer();
        const json = gltfJsonFromBuffer(buf);
        if (!json) { setStatus(`${f.name}: glTF로 읽을 수 없습니다(손상/비표준).`); continue; }
        const summary = summarizeGltf(json);
        const proposal = proposeImport(summary, undefined, hintFromFileName(d.rel, AGENTS, ABILITY_RESOLVE));
        const side = sidecarsOf(d, all);
        let file: string;
        let materials: MaterialTable | undefined, texNote: string | undefined, fixups: SlotFixups | undefined, held: HeldTable | undefined, timing: WeaponTiming | undefined;
        if (side.textures.length || side.json) {
          // model + its textures go together under imported/<name>/ (textures flattened into textures/)
          // folder from the parent folder + file name, so agents/yoru/fp.glb and agents/jett/fp.glb do not collide
          const parent = dirOf(d.rel).split('/').pop() ?? '';
          const st = stemOf(f.name);
          const folder = safeSeg(parent && !st.toLowerCase().includes(parent.toLowerCase()) ? `${parent}_${st}` : st).replace(/\./g, '_');
          file = `imported/${folder}/${safeSeg(f.name)}`;
          let sideJson: unknown = null;
          if (side.json) { try { sideJson = JSON.parse(await side.json.file.text()); } catch { /* unreadable → name matching only */ } }
          // textures the sidecar points at OUTSIDE this model's folder (shared attachments, eyes, a
          // companion model's maps): resolve the written relative path against the dropped tree
          const dirHere = dirOf(d.rel);
          const have = new Set(side.textures.map((t) => t.rel));
          for (const ref of sidecarTextureRefs(sideJson, materialNamesOf(json))) {
            const rel = normalizeRelPath(`${dirHere}/${ref}`);
            const hit = have.has(rel) ? null : all.find((x) => x.rel === rel);
            if (hit) { side.textures.push(hit); have.add(rel); }
          }
          const texPaths: string[] = []; let skipped = 0;
          for (const t of side.textures) {
            if (/\.(dds|ktx2)$/i.test(t.rel)) { skipped++; continue; }
            const tp = `imported/${folder}/textures/${safeSeg(t.file.name)}`;
            const r = await bridge.packWriteFile(tp, new Uint8Array(await t.file.arrayBuffer()));
            if (r.ok) texPaths.push(tp); else skipped++;
          }
          const matNames = materialNamesOf(json);
          { const f = sidecarFixups(sideJson); if (f.attach?.length || f.hideMaterials?.length) fixups = f; }
          { const h = sidecarHeld(sideJson); if (Object.keys(h).length) held = h; }
          timing = sidecarTiming(sideJson);
          materials = buildMaterialTable(sideJson, texPaths, matNames);
          const bound = Object.keys(materials).length;
          texNote = `텍스처 ${texPaths.length}개 복사 · 재질 ${bound}/${matNames.length}개 연결${side.json ? ` (${side.json.file.name})` : ''}${skipped ? ` · ${skipped}개 건너뜀(DDS/KTX2는 PNG로 변환 필요)` : ''}`;
          if (!bound) materials = undefined;
        } else {
          const parentDir = dirOf(d.rel).split('/').pop() ?? '';
          file = safeImportPath(parentDir && !f.name.toLowerCase().includes(parentDir.toLowerCase()) ? `${parentDir}_${f.name}` : f.name, taken);
        }
        taken.add(file);
        const res = await bridge.packWriteFile(file, new Uint8Array(buf));
        if (!res.ok) { setStatus(`${f.name}: 복사 실패 — ${res.error ?? ''}`); continue; }
        added.push({ ...itemFromProposal(d.rel, file, buf, proposal, proposal.kind), materials, fixups, held, timing, texNote });
      } catch (e) { setStatus(`${f.name}: 처리 실패 — ${String((e as Error).message)}`); }
    }
    if (added.length) { setItems((xs) => [...xs, ...added]); setStatus(`${added.length}개 추가됨 — 종류와 매핑을 확인하세요.`); }
    setBusy(false);
  }

  async function save() {
    setBusy(true); setSaved(null); setStatus('pack.json 작성 중…');
    try {
      const base = (await loadUserPack(true).then((d) => d).catch(() => null));
      // re-read the raw manifest to merge onto (loadUserPack returns the normalised pack; the raw JSON is better for round-trip)
      const rawBase = await bridge.packManifest().catch(() => null);
      const json = buildPackJson(rawBase ?? (base ? base.pack : {}), items.map(entryOf));
      const { issues } = validatePack(json);
      const fatal = issues.filter((i) => i.fatal);
      if (fatal.length) { setStatus(`저장 보류 — 검증 실패: ${fatal.map((i) => i.message).join(' / ')}`); setBusy(false); return; }
      const res = await bridge.packWriteManifest(json);
      if (!res.ok) { setStatus(`저장 실패 — ${res.error ?? ''}`); setBusy(false); return; }
      await loadUserPack(true); // bust the cache so the viewer + next match load the new pack (no app restart)
      onApplied?.();
      setSaved(`저장됨 → ${res.dir ?? ''} · 슬롯 ${items.length}개 반영. 뷰어/다음 경기에서 바로 적용됩니다.`);
      setStatus('');
    } catch (e) { setStatus(`저장 실패 — ${String((e as Error).message)}`); }
    setBusy(false);
  }

  async function optimize(it: WizardItem) {
    update(it.id, { optNote: '최적화 중…' });
    const res = await bridge.packOptimize(it.file, PACK_BUDGET.medium.texPx);
    if (res.ok && res.outFile) update(it.id, { file: res.outFile, optNote: `최적화본 사용: ${res.outFile}` });
    else update(it.id, { optNote: res.error ?? '최적화 실패' });
  }

  // Bake the procedural auto-motion into AnimationClips and re-export as "<name>.auto.glb" (the original
  // file is never overwritten) — a Blender starting point. Local only, nothing committed.
  async function bake(it: WizardItem) {
    update(it.id, { bakeNote: '자동 모션 굽는 중…' });
    try {
      const res = await bakeAutoGlb(it);
      update(it.id, res.ok
        ? { bakeNote: `구움 → ${res.outFile} · 클립 ${res.count}개(걷기·달리기·조준·사격·재장전·사망 등). 가져오기에 추가해 다듬을 수 있습니다.` }
        : { bakeNote: res.error ?? '굽기 실패' });
    } catch (e) { update(it.id, { bakeNote: `굽기 실패 — ${String((e as Error).message)}` }); }
  }

  return (
    <section className="dev-importwizard pad" data-testid="model-import-wizard">
      <div className="attr-grouplabel">모델 가져오기 마법사 <span className="muted small">GLB/glTF를 넣으면 자동으로 분석·매핑합니다 · 로컬 전용(저장소에 커밋되지 않음)</span></div>

      <div
        className={`import-drop ${dragOver ? 'over' : ''}`} data-testid="import-dropzone"
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); const dt = e.dataTransfer; if (dt?.files?.length) void collectDropped(dt).then((d) => addFiles(d)); }}
        onClick={() => inputRef.current?.click()}
        role="button" tabIndex={0}
      >
        <div className="import-drop-main">여기로 <b>GLB / glTF</b> 파일이나 <b>폴더</b>를 끌어다 놓거나 클릭해 선택 (여러 개 가능)</div>
        <div className="muted small">같은 폴더의 &lt;이름&gt;.materials.json · textures/ 도 함께 가져와 재질에 입힙니다 · 무기는 파일명의 총 이름(스킨 포함)으로 인식</div>
        <div className="muted small">전신 캐릭터·1인칭 팔·무기·스킬 모델 모두 지원 · 권리가 있는 모델만 사용하세요</div>
        <input ref={inputRef} type="file" accept=".glb,.gltf,.json,.png,.jpg,.jpeg,.webp,.tga,model/gltf-binary,model/gltf+json" multiple hidden
          data-testid="import-file-input"
          onChange={(e) => { if (e.target.files?.length) void addFiles(e.target.files); e.target.value = ''; }} />
        <input ref={dirRef} type="file" multiple hidden data-testid="import-dir-input"
          onChange={(e) => { if (e.target.files?.length) void addFiles(e.target.files); e.target.value = ''; }} />
      </div>
      <div className="row small" style={{ gap: 8, marginTop: 6 }}>
        <button className="fog-demo" data-testid="import-pick-folder" disabled={busy} onClick={() => dirRef.current?.click()}>폴더 선택…</button>
        <button className="fog-demo" disabled={busy} onClick={() => inputRef.current?.click()}>파일 선택…</button>
        <span className="muted">폴더를 고르면 하위 폴더(agents/요원, weapons/총)까지 전부 가져옵니다</span>
      </div>

      <div className="row small" style={{ gap: 10, alignItems: 'center', margin: '8px 0' }}>
        <button className="fog-demo" data-testid="import-save" disabled={busy || items.length === 0} onClick={() => void save()}>저장 · 적용</button>
        <span className="muted" data-testid="import-status">{status}</span>
        {saved && <span style={{ color: '#5fd38a' }} data-testid="import-saved">{saved}</span>}
      </div>

      {items.length === 0 && <div className="muted small">아직 추가된 모델이 없습니다. 위에 파일을 넣어 시작하세요.</div>}
      {items.length > 0 && <ImportSummary items={items} />}
      {items.length > 0 && <AgentTable items={items} onChange={update} live={live} />}
      {items.map((it) => <ItemEditor key={it.id} item={it} onChange={(p) => update(it.id, p)} onRemove={() => remove(it.id)} onOptimize={() => void optimize(it)} onBake={() => void bake(it)} live={live} />)}
    </section>
  );
}

/** Stable slot identity for an item that WILL be saved (empty key = 미지정, excluded). */
function slotIdOf(it: WizardItem): string | null {
  if (!it.key) return null;
  if (it.kind === 'animation') return `animations.${it.animTarget}:${it.key}`;
  const section = it.kind === 'character' ? 'characters' : it.kind === 'firstPerson' ? 'firstPerson' : it.kind === 'weapon' ? 'weapons' : 'props';
  return `${section}:${it.key}`;
}

/** Top-of-list summary: how many of each kind, how many 미지정(저장 안 됨), and a warning when two or more
 *  items would write to the SAME slot (the last one wins, so the user likely wants to fix it). */
function ImportSummary({ items }: { items: WizardItem[] }) {
  const counts = { character: 0, firstPerson: 0, weapon: 0, animation: 0, prop: 0, unassigned: 0 } as Record<string, number>;
  const bySlot = new Map<string, WizardItem[]>();
  for (const it of items) {
    if (isUnassigned(it)) { counts.unassigned++; continue; }
    counts[it.kind]++;
    const id = slotIdOf(it);
    if (id) { const a = bySlot.get(id) ?? []; a.push(it); bySlot.set(id, a); }
  }
  const dups = [...bySlot.entries()].filter(([, a]) => a.length > 1);
  return (
    <div className="import-summary" data-testid="import-summary" style={{ margin: '6px 0', padding: '6px 10px', background: '#141a22', borderRadius: 6 }}>
      <div className="small">
        <b>요약</b> · 전신 {counts.character} · 1인칭 {counts.firstPerson} · 무기 {counts.weapon} · 애니메이션 {counts.animation} · 스킬 {counts.prop}
        {counts.unassigned > 0 && <span style={{ color: '#e3b23c' }}> · 미지정 {counts.unassigned}(저장 안 됨)</span>}
      </div>
      {dups.length > 0 && (
        <ul className="small" data-testid="import-dup-warn" style={{ color: '#e3b23c', margin: '4px 0 0' }}>
          {dups.map(([id, a]) => <li key={id}>⚠ 같은 슬롯에 {a.length}개가 겹칩니다({id.replace(/^.*?:/, '')}) — {a.map((x) => KIND_SHORT[x.kind]).join(', ')}. 마지막 항목만 반영됩니다</li>)}
        </ul>
      )}
    </div>
  );
}

/** Agent × [전신(cs) | 1인칭(fp)] assignment grid: pick which imported model fills each agent's slot
 *  without hunting through the per-item editors. Each cell lists the character / fp items by file name;
 *  choosing one sets that item's key to the agent (and clears whatever item held the agent before), so
 *  the grid and the item editors stay in sync. The current / selected match comp's agents (★) show first. */
function AgentTable({ items, onChange, live }: { items: WizardItem[]; onChange: (id: number, patch: Partial<WizardItem>) => void; live: readonly string[] }) {
  const [showAll, setShowAll] = useState(false);
  const LIVE_SET = useMemo(() => new Set(live), [live]);
  const chars = items.filter((i) => i.kind === 'character');
  const fps = items.filter((i) => i.kind === 'firstPerson');
  if (!chars.length && !fps.length) return null;

  const held = (list: WizardItem[], slug: string) => list.find((i) => i.key === slug);
  const assign = (list: WizardItem[], slug: string, id: number) => {
    for (const it of list) if (it.key === slug && it.id !== id) onChange(it.id, { key: '' }); // one model per agent slot
    if (id >= 0) onChange(id, { key: slug });
  };
  const assignedSlugs = new Set<string>([...chars, ...fps].filter((i) => i.key && !i.key.includes(':')).map((i) => i.key));
  const rows = AGENTS
    .filter((a) => showAll || LIVE_SET.has(a.slug) || assignedSlugs.has(a.slug))
    .sort((a, b) => Number(LIVE_SET.has(b.slug)) - Number(LIVE_SET.has(a.slug)) || a.name.localeCompare(b.name));

  const cell = (list: WizardItem[], slug: string) => {
    if (!list.length) return <span className="muted small">—</span>;
    const cur = held(list, slug);
    return (
      <select value={cur ? String(cur.id) : ''} onChange={(e) => assign(list, slug, e.target.value ? Number(e.target.value) : -1)}>
        <option value="">(없음)</option>
        {list.map((it) => <option key={it.id} value={it.id}>{stemOf(it.name)}</option>)}
      </select>
    );
  };

  return (
    <div className="import-agenttable" data-testid="import-agent-table" style={{ margin: '6px 0', padding: '6px 10px', background: '#141a22', borderRadius: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="small"><b>요원별 배정</b> <span className="muted">요원마다 전신(cs)·1인칭(fp) 모델을 한눈에 지정 · ★=현재/선택 조합 요원</span></div>
        <button className="fog-demo small" data-testid="import-agent-table-all" onClick={() => setShowAll((v) => !v)}>{showAll ? '조합 요원만' : '모든 요원'}</button>
      </div>
      <table className="small" style={{ width: '100%', borderCollapse: 'collapse', marginTop: 4 }}>
        <thead><tr style={{ textAlign: 'left', color: '#8aa' }}><th>요원</th><th>전신 (cs)</th><th>1인칭 (fp)</th></tr></thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.slug} data-testid={`import-agent-row-${a.slug}`} style={{ borderTop: '1px solid #222a33' }}>
              <td style={{ padding: '2px 6px 2px 0' }}>{a.name}{LIVE_SET.has(a.slug) ? ' ★' : ''} <span className="muted">({a.slug})</span></td>
              <td style={{ padding: '2px 6px' }}>{cell(chars, a.slug)}</td>
              <td style={{ padding: '2px 6px' }}>{cell(fps, a.slug)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Conf({ v }: { v: number | undefined }) {
  if (v == null) return <span className="muted small">·</span>;
  const pct = Math.round(v * 100);
  const col = v >= 0.75 ? '#5fd38a' : v >= 0.45 ? '#e3b23c' : '#e8716b';
  return <span className="small" style={{ color: col }} title="자동 매핑 신뢰도">{pct}%</span>;
}

function ItemEditor({ item, onChange, onRemove, onOptimize, onBake, live }: { item: WizardItem; onChange: (p: Partial<WizardItem>) => void; onRemove: () => void; onOptimize: () => void; onBake: () => void; live: readonly string[] }) {
  const s = item.proposal.summary;
  const boneNames = s.boneNames.length ? s.boneNames : s.nodeNames;
  const drivable = humanoidIsDrivable(item.humanoid);
  const clipNames = s.clipNames;
  // animation items target a weapon id/class (fp arms OR gun motion), same key set as weapons
  const targets = item.kind === 'character' || item.kind === 'firstPerson' ? agentTargets(live) : item.kind === 'weapon' || item.kind === 'animation' ? weaponTargets() : propTargets(live);
  const kg = item.proposal.kindGuess;
  const unassigned = isUnassigned(item);

  const setClip = (our: string, v: string) => onChange({ clips: { ...item.clips, [our]: v } });
  const setBone = (b: CharBone, v: string) => onChange({ bones: { ...item.bones, [b]: v || undefined } });
  const setHuman = (b: HumanoidBone, v: string) => onChange({ humanoid: { ...item.humanoid, [b]: v || undefined } });

  const changeKind = (kind: ImportKind) => {
    // re-propose from the same summary for the new kind, keep the saved file
    const p = proposeImport(s, kind, hintFromFileName(item.name, AGENTS, ABILITY_RESOLVE));
    onChange({ kind, key: p.resolved ? p.suggestedKey : '', scale: p.scale, forwardAxis: p.forwardAxis, originY: p.originY, bones: { ...p.bones }, humanoid: { ...p.humanoid }, weaponBone: p.weaponBone ?? '', clips: { ...p.clips }, muzzle: p.muzzle, animTarget: p.animTarget, proposal: { ...item.proposal } });
  };

  const copyBones = () => { void navigator.clipboard?.writeText(boneNames.join('\n')).catch(() => {}); };

  const clipSet = item.kind === 'character' ? CHAR_CLIPS : item.kind === 'firstPerson' ? FP_CLIPS : item.kind === 'weapon' ? WEAPON_CLIPS : [];

  return (
    <div className="import-item" data-testid={`import-item-${item.id}`}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <b>{item.name}</b> <span className="muted small">→ {item.file}</span>
          {unassigned && <span className="small" data-testid={`import-unassigned-${item.id}`} style={{ marginLeft: 8, color: '#e3b23c' }}>⚠ 미지정 · 저장 안 됨 — 대상을 고르세요</span>}
        </div>
        <div className="row small" style={{ gap: 6 }}>
          <button className="fog-demo" data-testid={`import-copybones-${item.id}`} onClick={copyBones} title="이 모델의 본 이름 목록을 클립보드로 복사(자동 모션 본 규칙 보완용)" disabled={!boneNames.length}>본 이름 복사({boneNames.length})</button>
          <button className="detail-close" onClick={onRemove} title="제거">✕</button>
        </div>
      </div>

      <div className="row small" style={{ gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ minWidth: 300 }}>
          <div className="import-row">
            <label>종류</label>
            <select data-testid={`import-kind-${item.id}`} value={item.kind} onChange={(e) => changeKind(e.target.value as ImportKind)}>
              {KIND_ORDER.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
            <span className="muted small">자동추정: {KIND_LABEL[kg.kind]} <Conf v={kg.confidence} /> · {kg.reasons.join(', ')}</span>
          </div>

          {item.kind === 'animation' && (
            <div className="import-row">
              <label>동작 대상</label>
              <select data-testid={`import-animtarget-${item.id}`} value={item.animTarget} onChange={(e) => onChange({ animTarget: e.target.value as 'fp' | 'weapon' })}>
                <option value="fp">1인칭 팔 동작 (FP_)</option>
                <option value="weapon">총기 동작 (GN_)</option>
              </select>
              <span className="muted small">들고 있는 무기의 {item.animTarget === 'fp' ? '팔' : '총'}에 본 이름으로 입혀집니다</span>
            </div>
          )}
          <div className="import-row">
            <label>{item.kind === 'character' ? '요원/역할 (cs)' : item.kind === 'firstPerson' ? '요원/기본 (fp)' : item.kind === 'weapon' ? '무기 클래스' : item.kind === 'animation' ? '무기(동작)' : '스킬 슬롯'}</label>
            <select data-testid={`import-key-${item.id}`} value={item.key} onChange={(e) => onChange({ key: e.target.value })}>
              <option value="">미지정 · 저장 안 함</option>
              {item.kind === 'firstPerson' && <option value="default">기본(default) · 모든 요원</option>}
              {targets.map((t) => <option key={t.value} value={t.value}>{t.label}{t.live ? ' ★' : ''}</option>)}
            </select>
            <span className="muted small">{item.kind === 'animation' ? '이 동작을 어떤 무기에 쓸지' : '★ = 현재 데모 경기에 나오는 요원(바로 보임)'}</span>
          </div>

          {(item.kind === 'character') && (
            <>
              <div className="import-row"><label>스케일</label><input type="number" step="0.01" value={item.scale} data-testid={`import-scale-${item.id}`} onChange={(e) => onChange({ scale: Number(e.target.value) || 1 })} /><span className="muted small">사람 ≈ 1.8m 기준 자동</span></div>
              <div className="import-row"><label>정면 축</label>
                <select value={item.forwardAxis} onChange={(e) => onChange({ forwardAxis: e.target.value as Axis })}>{AXES.map((a) => <option key={a} value={a}>{a}</option>)}</select>
                <span className="muted small">우리 규약 +X 정면</span>
              </div>
              <div className="import-row"><label>바닥 보정 originY</label><input type="number" step="0.01" value={item.originY} onChange={(e) => onChange({ originY: Number(e.target.value) || 0 })} /></div>
            </>
          )}
          {item.kind === 'firstPerson' && (
            <>
              <div className="import-row"><label>FOV</label><input type="number" step="1" value={item.fov} onChange={(e) => onChange({ fov: Number(e.target.value) || 70 })} /></div>
              <div className="import-row"><label>무기 본</label>
                <select data-testid={`import-weaponbone-${item.id}`} value={item.weaponBone} onChange={(e) => onChange({ weaponBone: e.target.value })}>
                  <option value="">(루트에 부착)</option>
                  {boneNames.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </div>
              <div className="import-row"><label>카메라 오프셋</label>
                {[0, 1, 2].map((i) => <input key={i} type="number" step="0.01" style={{ width: 64 }} value={item.camOffset[i]} onChange={(e) => { const c = [...item.camOffset] as [number, number, number]; c[i] = Number(e.target.value) || 0; onChange({ camOffset: c }); }} />)}
              </div>
            </>
          )}
          {item.kind === 'weapon' && (
            <div className="import-row"><label>총구(muzzle)</label>
              {[0, 1, 2].map((i) => <input key={i} type="number" step="0.01" style={{ width: 64 }} value={item.muzzle[i]} onChange={(e) => { const m = [...item.muzzle] as [number, number, number]; m[i] = Number(e.target.value) || 0; onChange({ muzzle: m }); }} />)}
              <span className="muted small">가장 긴 축 끝 자동</span>
            </div>
          )}
          {item.kind === 'prop' && (
            <>
              <div className="import-row"><label>스케일</label><input type="number" step="0.01" value={item.scale} onChange={(e) => onChange({ scale: Number(e.target.value) || 1 })} /></div>
              <div className="import-row"><label>originY</label><input type="number" step="0.01" value={item.originY} onChange={(e) => onChange({ originY: Number(e.target.value) || 0 })} /></div>
            </>
          )}

          {/* bone mapping (character only) */}
          {item.kind === 'character' && (
            <div className="import-maptable" data-testid={`import-bones-${item.id}`}>
              <div className="import-maptable-head">본 매핑</div>
              {CHAR_BONES.map((b) => (
                <div className="import-row" key={b}>
                  <label>{BONE_LABEL[b]}</label>
                  <select value={item.bones[b] ?? ''} onChange={(e) => setBone(b, e.target.value)}>
                    <option value="">(없음)</option>
                    {boneNames.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                  <Conf v={item.bones[b] === item.proposal.bones[b] ? item.proposal.boneConf[b] : undefined} />
                </div>
              ))}
            </div>
          )}
          {/* humanoid bone mapping (character only) — drives procedural auto-motion when clips are missing */}
          {item.kind === 'character' && (
            <div className="import-maptable" data-testid={`import-humanoid-${item.id}`}>
              <div className="import-maptable-head">
                자동 모션 본 <span className="muted small">(클립이 없어도 이 본들로 걷기·사격 등 절차적 모션을 입힙니다)</span>
                {' '}{drivable ? <span style={{ color: '#5fd38a' }}>✓ 구동 가능</span> : <span style={{ color: '#e3b23c' }}>본 더 필요(골반+다리+팔)</span>}
              </div>
              {HUMANOID_BONES.map((b) => (
                <div className="import-row" key={b}>
                  <label>{HUMANOID_LABEL[b]}</label>
                  <select value={item.humanoid[b] ?? ''} onChange={(e) => setHuman(b, e.target.value)}>
                    <option value="">(없음)</option>
                    {boneNames.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                  <Conf v={item.humanoid[b] === item.proposal.humanoid[b] ? item.proposal.humanoidConf[b] : undefined} />
                </div>
              ))}
            </div>
          )}
          {/* clip mapping */}
          {clipSet.length > 0 && (
            <div className="import-maptable" data-testid={`import-clips-${item.id}`}>
              <div className="import-maptable-head">클립 매핑 {clipNames.length === 0 && <span className="muted small">(이 파일에 애니메이션 클립 없음)</span>}</div>
              {clipSet.map((c) => (
                <div className="import-row" key={c}>
                  <label>{c}</label>
                  <select value={item.clips[c] ?? ''} onChange={(e) => setClip(c, e.target.value)}>
                    <option value="">(없음 → 폴백)</option>
                    {clipNames.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                  <Conf v={item.clips[c] === item.proposal.clips[c] ? item.proposal.clipConf[c] : undefined} />
                </div>
              ))}
            </div>
          )}

          {item.kind === 'animation' && (
            <div className="import-maptable" data-testid={`import-animclips-${item.id}`}>
              <div className="import-maptable-head">동작 매핑 <span className="muted small">(클립 이름 → 동작, 런타임에서 본 이름으로 바인딩)</span></div>
              {Object.keys(item.clips).length === 0
                ? <div className="import-row"><span className="muted small">매핑된 동작이 없습니다(클립 이름이 fire/reload/equip/inspect/idle과 안 맞음)</span></div>
                : Object.entries(item.clips).map(([our, glb]) => (
                  <div className="import-row" key={our}><label>{our}</label><span className="small">{glb}</span></div>
                ))}
            </div>
          )}

          {item.kind !== 'animation' && (
          <div className="row small" style={{ gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
            <button className="fog-demo" onClick={onOptimize} title="텍스처를 중 예산(1024px)으로 줄인 최적화 사본을 만듭니다(선택 의존성 필요)">중 최적화 사본</button>
            {item.optNote && <span className="muted">{item.optNote}</span>}
            {item.texNote && <span className="muted" data-testid={`import-texnote-${item.id}`}>{item.texNote}</span>}
          </div>
          )}
          {item.kind === 'character' && (
            <div className="row small" style={{ gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
              <button className="fog-demo" data-testid={`import-bake-${item.id}`} disabled={!drivable} onClick={onBake}
                title="절차적 자동 모션을 AnimationClip으로 샘플링해 &lt;이름&gt;.auto.glb로 내보냅니다(원본은 보존). Blender에서 다듬을 출발점">
                자동 모션을 클립으로 굽기
              </button>
              {!drivable && <span className="muted small">자동 모션 본을 더 매핑하면 활성화됩니다</span>}
              {item.bakeNote && <span className="muted">{item.bakeNote}</span>}
            </div>
          )}
        </div>

        {item.kind !== 'animation'
          ? <ItemPreview item={item} />
          : <div className="small muted" data-testid={`import-preview-${item.id}`} style={{ width: 360 }}>애니메이션 전용 파일(메시 없음) — 경기에서 선택한 무기의 {item.animTarget === 'fp' ? '1인칭 팔' : '총기'}에 입혀집니다. 클립 {s.clipNames.length}개.</div>}
      </div>
    </div>
  );
}

/** Build a validated single-slot pack from the item's current state, so the preview uses the real loader. */
function builtSlot(item: WizardItem): { kind: ImportKind; slot: unknown } | null {
  const section = item.kind === 'character' ? 'characters' : item.kind === 'firstPerson' ? 'firstPerson' : item.kind === 'weapon' ? 'weapons' : 'props';
  const raw = { version: 1, [section]: { preview: buildSlot(entryOf(item)) } };
  const { pack } = validatePack(raw);
  const slot = item.kind === 'character' ? pack.characters.preview : item.kind === 'firstPerson' ? pack.firstPerson.preview : item.kind === 'weapon' ? pack.weapons.preview : pack.props.preview;
  return slot ? { kind: item.kind, slot } : null;
}

/** Bake the procedural auto-motion into clips and export "<name>.auto.glb" (never overwrites the original). */
async function bakeAutoGlb(item: WizardItem): Promise<{ ok: boolean; outFile?: string; count?: number; error?: string }> {
  const built = builtSlot(item);
  const slot = built?.kind === 'character' ? (built.slot as CharacterSlot) : null;
  if (!slot || !humanoidIsDrivable(slot.humanoid)) return { ok: false, error: '자동 모션 본(골반+다리+팔)이 부족합니다' };
  const gltf = await parsePackGltf(item.buf.slice(0), item.materials);
  orientCharacter(gltf.scene, slot.scale, slot.forwardAxis, slot.originY);
  const frame = new THREE.Group(); frame.add(gltf.scene); // character frame (+X forward) = the oriented model's parent
  const rt = new HumanoidRetarget(gltf.scene, slot.humanoid!, undefined, frame);
  if (!rt.active) return { ok: false, error: '본을 찾지 못했습니다' };
  const { clips } = bakeClips(rt, selectAnimState);
  rt.resetBind();                                   // export from a neutral pose; clips carry the motion
  const ab = await new Promise<ArrayBuffer>((resolve, reject) =>
    new GLTFExporter().parse(gltf.scene, (r) => resolve(r as ArrayBuffer), (e) => reject(new Error(String((e as { message?: string })?.message ?? e))), { binary: true, animations: clips, onlyVisible: false }));
  const outFile = item.file.replace(/\.(glb|gltf)$/i, '') + '.auto.glb';
  const res = await bridge.packWriteFile(outFile, new Uint8Array(ab));
  return res.ok ? { ok: true, outFile, count: clips.length } : { ok: false, error: res.error };
}

function ItemPreview({ item }: { item: WizardItem }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState('로딩…');
  const [warns, setWarns] = useState<string[]>([]);
  const [clip, setClip] = useState('idle');
  const clipRef = useRef('idle');
  clipRef.current = clip;
  // rebuild the preview when the mapping that affects geometry/orientation changes
  const slotKey = useMemo(() => JSON.stringify([item.kind, item.file, item.scale, item.forwardAxis, item.originY, item.bones, item.humanoid, item.clips, item.weaponBone, item.camOffset, item.fov, item.muzzle]), [item]);

  // A browser allows only ~16 live WebGL contexts; a whole-folder import yields hundreds of items, so the
  // preview (one renderer each) is only built while its box is on/near the screen and released when it
  // scrolls away — otherwise the oldest contexts are lost and three.js throws on every shader compile.
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = mountRef.current; if (!el) return;
    const io = new IntersectionObserver((es) => { for (const e of es) setNear(e.isIntersecting); }, { rootMargin: '300px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    setWarns([]);
    let alive = true; const mount = mountRef.current!; const W = 360, H = 300;
    const fp = item.kind === 'firstPerson';
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(1.5, globalThis.devicePixelRatio || 1)); renderer.setSize(W, H);
    mount.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    // full-body uses a neutral match-like key/fill; fp uses the FP mood
    scene.add(new THREE.HemisphereLight(fp ? 0xe8f1ff : 0xdcecff, 0x20242c, 1.4));
    const key = new THREE.DirectionalLight(0xffe7cc, 1.7); key.position.set(fp ? -1 : 2, fp ? 2 : 4, fp ? 1 : 3); scene.add(key);
    if (!fp) scene.add(new THREE.GridHelper(4, 8, 0x3a4350, 0x262c35));
    const camera = new THREE.PerspectiveCamera(fp ? item.fov : 45, W / H, 0.01, 100);
    if (fp) camera.position.set(0, 0, 0.001); else { camera.position.set(2.2, 1.6, 2.6); camera.lookAt(0, 1, 0); }
    const pivot = new THREE.Group(); scene.add(pivot);
    let raf = 0, yaw = 0, dragging = false, lastX = 0;
    const onDown = (e: PointerEvent) => { dragging = true; lastX = e.clientX; };
    const onMove = (e: PointerEvent) => { if (dragging) { yaw += (e.clientX - lastX) * 0.01; lastX = e.clientX; } };
    const onUp = () => { dragging = false; };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
    const marker = (o: THREE.Object3D | null, c: number) => { if (o) { const a = new THREE.AxesHelper(0.2); (a.material as THREE.Material & { depthTest: boolean }).depthTest = false; o.add(a); } };

    let anim: ((t: number) => void) | null = null;
    let disposer: (() => void) | null = null;
    (async () => {
      const built = builtSlot(item);
      if (!built) { setInfo('미리보기를 만들 수 없습니다'); return; }
      try {
        let root: THREE.Object3D | null = null; const w: string[] = [];
        if (built.kind === 'character') {
          const ch = await loadCharacter(item.buf.slice(0), built.slot as Parameters<typeof loadCharacter>[1]);
          if (!ch) throw new Error('char'); root = ch.root; marker(ch.weaponSocket, 0x3fd0ff);
          anim = (t) => ch.animate(selectAnimState(clipInput(clipRef.current, t)), t);
          if (ch.hasRetarget) w.push(`자동 모션 활성 — 클립이 없는 상태는 매핑된 본 ${ch.retargetRoles.length}개로 절차적 구동(걷기·조준·사격·재장전·사망 등)`);
          if (ch.missingClips.length) w.push(`누락 클립: ${ch.missingClips.join(', ')} → ${ch.hasRetarget ? '자동 모션' : '절차적 폴백'}`);
          if (ch.missingBones.length) w.push(`누락 본: ${ch.missingBones.join(', ')}`);
          disposer = () => ch.dispose();
          budget(ch.root, w);
        } else if (built.kind === 'firstPerson') {
          const f = await loadFirstPerson(item.buf.slice(0), built.slot as Parameters<typeof loadFirstPerson>[1]);
          if (!f) throw new Error('fp'); f.root.position.set(item.camOffset[0], item.camOffset[1], item.camOffset[2]); root = f.root; marker(f.weaponBone, 0x3fd0ff);
          anim = (t) => f.driveState(selectAnimState({ tMs: t, alive: true, shotsMs: clipRef.current === 'fire' ? [Math.floor(t / 1000) * 1000] : [] }), t);
          disposer = () => f.dispose(); budget(f.root, w);
        } else if (built.kind === 'weapon') {
          const wp = await loadWeapon(item.buf.slice(0), built.slot as Parameters<typeof loadWeapon>[1]);
          if (!wp) throw new Error('weapon'); root = wp.tpMount; marker(wp.muzzle, 0xffb060);
          anim = (t) => wp.update(selectAnimState({ tMs: t, alive: true, shotsMs: [Math.floor(t / 1200) * 1200] }), t);
          disposer = () => wp.dispose(); budget(wp.tpMount, w);
        } else {
          const pr = await loadProp(item.buf.slice(0), built.slot as Parameters<typeof loadProp>[1]);
          if (!pr) throw new Error('prop'); root = pr.root; disposer = () => pr.dispose(); budget(pr.root, w);
        }
        if (!alive || !root) { disposer?.(); return; }
        pivot.add(root); setWarns(w);
      } catch (e) { setInfo(`로드 실패: ${String((e as Error).message)}`); }
    })();

    function budget(root: THREE.Object3D, w: string[]) {
      const quality = 'high' as const;
      const sum = summarizeSlot(root, quality);
      const bones = item.proposal.summary.boneNames.length;
      if (bones > 256) w.push(`본 ${bones}개 — 과다할 수 있습니다`);
      setInfo(`삼각형 ${sum.tris.toLocaleString()} · 텍스처 ${sum.textures}장(최대 ${sum.maxTexPx}px) · 본 ${bones} · 메모리 ~${(sum.estBytes / 1048576).toFixed(1)}MB`);
      setWarns((prev) => [...prev, ...sum.warnings]);
      // show the medium downscale effect too
      const n = downscaleTextures(root, PACK_BUDGET.medium.texPx);
      if (n) w.push(`중 품질에서 텍스처 ${n}개가 ${PACK_BUDGET.medium.texPx}px로 축소됩니다`);
    }

    const loop = (t: number) => { if (!alive) return; if (!dragging && !item.kind.startsWith('firstPerson')) yaw += 0.004; pivot.rotation.y = yaw; anim?.(t); renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => {
      alive = false; cancelAnimationFrame(raf);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp);
      disposer?.(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    };
  }, [slotKey, near]); // eslint-disable-line react-hooks/exhaustive-deps

  const previewClips = item.kind === 'character' ? ['idle', 'walk', 'run', 'crouch', 'aim', 'shoot', 'reload', 'death'] : item.kind === 'firstPerson' ? ['idle', 'fire'] : [];
  return (
    <div>
      <div ref={mountRef} data-testid={`import-preview-${item.id}`} style={{ width: 360, height: 300, background: item.kind === 'firstPerson' ? '#0a0f16' : '#0b131b', borderRadius: 6 }} />
      <div className="small muted" style={{ marginTop: 4 }}>{info} · 드래그로 회전 · 파란 축=무기 소켓 · 주황 축=총구</div>
      {previewClips.length > 0 && (
        <div className="small" style={{ marginTop: 4 }}>클립:&nbsp;
          <select value={clip} onChange={(e) => setClip(e.target.value)}>{previewClips.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        </div>
      )}
      {warns.length > 0 && <ul className="small" style={{ color: '#e3b23c', marginTop: 4 }}>{warns.map((x, n) => <li key={n}>⚠ {x}</li>)}</ul>}
    </div>
  );
}

/** Map a preview clip choice to an AnimInput the figure turns into that pose. */
function clipInput(clip: string, t: number): Parameters<typeof selectAnimState>[0] {
  switch (clip) {
    case 'walk': return { tMs: t, alive: true, moving: true, moveMode: 'walk' };
    case 'run': return { tMs: t, alive: true, moving: true, moveMode: 'run' };
    case 'crouch': return { tMs: t, alive: true, moving: true, moveMode: 'walk', crouched: true };
    case 'aim': return { tMs: t, alive: true, shotsMs: [t + 300] };
    case 'shoot': return { tMs: t, alive: true, shotsMs: [Math.floor(t / 1000) * 1000] };
    case 'reload': return { tMs: t, alive: true, shotsMs: [t - 1100], weapon: 'rifle' };
    case 'death': return { tMs: t, alive: false, deathMs: Math.floor(t / 3000) * 3000 };
    default: return { tMs: t, alive: true };
  }
}
