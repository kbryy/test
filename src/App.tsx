/* cspell:ignore markly annots Annot annot Markly Annots */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { JSX } from 'react';

type Size = { width: number; height: number };
type Rect = { x: number; y: number; w: number; h: number };
type Annotation = {
  id: string;
  rect: Rect;
  order: number;
  elementType: string;
  targetSelector: string;
  elementId: string; // SVG要素の一意識別子
  selected?: boolean;
};

const TARGET_SELECTOR = "rect,circle,ellipse,path,polygon,polyline,text,image"; // 必要に応じて拡張

function createId(): string {
  if ("crypto" in window && "randomUUID" in crypto) return crypto.randomUUID();
  return `id_${Date.now()}_${Math.round(Math.random() * 1_000_000)}`;
}

// SVG要素の固有識別子を生成（属性ベース）
function getElementUniqueId(element: SVGGraphicsElement): string {
  const tagName = element.tagName;
  const x = element.getAttribute('x') || '0';
  const y = element.getAttribute('y') || '0';
  const width = element.getAttribute('width') || '';
  const height = element.getAttribute('height') || '';
  const cx = element.getAttribute('cx') || '';
  const cy = element.getAttribute('cy') || '';
  const r = element.getAttribute('r') || '';
  const d = element.getAttribute('d') || '';
  const fill = element.getAttribute('fill') || '';
  
  // 要素の種類と主要属性を組み合わせて一意のIDを生成
  const attributes = [tagName, x, y, width, height, cx, cy, r, d, fill].filter(Boolean).join('|');
  
  // ハッシュ化して短縮（簡易版）
  let hash = 0;
  for (let i = 0; i < attributes.length; i++) {
    const char = attributes.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // 32bit整数に変換
  }
  
  return `${tagName}_${Math.abs(hash).toString(16)}`;
}

// 使用されていない関数を削除
// function toRectFromPoints は getBBoxInRoot の簡略化により不要になった

/** 要素のBBoxをルートSVG座標に変換して取得（CTMベースでCSS変換にも強い） */
function getBBoxInRoot(el: SVGGraphicsElement, rootSvg: SVGSVGElement): Rect | null {
  try {
    const bbox = el.getBBox();
    if (!bbox || bbox.width === 0 || bbox.height === 0) {
      console.warn('要素のBBoxが無効です:', bbox);
      return null;
    }

    const elScreenCTM = el.getScreenCTM();
    const rootScreenCTM = rootSvg.getScreenCTM();
    if (!elScreenCTM || !rootScreenCTM) {
      console.warn('CTMが取得できませんでした');
      return null;
    }

    const invRootScreenCTM = rootScreenCTM.inverse();

    const corners = [
      new DOMPoint(bbox.x, bbox.y),
      new DOMPoint(bbox.x + bbox.width, bbox.y),
      new DOMPoint(bbox.x, bbox.y + bbox.height),
      new DOMPoint(bbox.x + bbox.width, bbox.y + bbox.height),
    ]
      // 要素座標 -> 画面座標
      .map((p) => p.matrixTransform(elScreenCTM))
      // 画面座標 -> ルートSVG座標
      .map((p) => p.matrixTransform(invRootScreenCTM));

    const xs = corners.map((p) => p.x);
    const ys = corners.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    return {
      x: minX,
      y: minY,
      w: maxX - minX,
      h: maxY - minY,
    };
  } catch (error) {
    console.error('getBBox取得中にエラーが発生しました:', error);
    return null;
  }
}

/** 上→下、左→右の読み順で再採番 */
function renumberByReadingOrder(items: Annotation[]): Annotation[] {
  const ROW_THRESHOLD = 12; // px（SVG座標）。必要なら調整
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.rect.y - b.rect.y) > ROW_THRESHOLD) return a.rect.y - b.rect.y;
    return a.rect.x - b.rect.x;
  });
  return sorted.map((a, i) => ({ ...a, order: i + 1 }));
}

/** バッジと矩形の交差判定（円と矩形） */
function circleIntersectsRect(cx: number, cy: number, r: number, rect: Rect): boolean {
  const nearestX = Math.max(rect.x, Math.min(cx, rect.x + rect.w));
  const nearestY = Math.max(rect.y, Math.min(cy, rect.y + rect.h));
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy <= r * r;
}

/** 円同士の交差判定 */
function circlesOverlap(a: { x: number; y: number; r: number }, b: { x: number; y: number; r: number }, gap = 2): boolean {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const minDist = a.r + b.r + gap;
  return dx * dx + dy * dy < minDist * minDist;
}

/** バッジ候補位置（矩形の周囲8方向＋外側リング）を生成。遠い候補を優先（はみ出し許可） */
function getBadgeCandidates(rect: Rect, r: number, margin: number): Array<{ x: number; y: number }> {
  const m = margin + r; // 矩形の外側に半径分も考慮
  const base = [
    { x: rect.x - m, y: rect.y - m }, // NW
    { x: rect.x + rect.w / 2, y: rect.y - m }, // N
    { x: rect.x + rect.w + m, y: rect.y - m }, // NE
    { x: rect.x + rect.w + m, y: rect.y + rect.h / 2 }, // E
    { x: rect.x + rect.w + m, y: rect.y + rect.h + m }, // SE
    { x: rect.x + rect.w / 2, y: rect.y + rect.h + m }, // S
    { x: rect.x - m, y: rect.y + rect.h + m }, // SW
    { x: rect.x - m, y: rect.y + rect.h / 2 }, // W
  ];

  // より遠い第2リング候補（優先）
  const m2 = m * 2.2;
  const base2 = [
    { x: rect.x - m2, y: rect.y - m2 },
    { x: rect.x + rect.w / 2, y: rect.y - m2 },
    { x: rect.x + rect.w + m2, y: rect.y - m2 },
    { x: rect.x + rect.w + m2, y: rect.y + rect.h / 2 },
    { x: rect.x + rect.w + m2, y: rect.y + rect.h + m2 },
    { x: rect.x + rect.w / 2, y: rect.y + rect.h + m2 },
    { x: rect.x - m2, y: rect.y + rect.h + m2 },
    { x: rect.x - m2, y: rect.y + rect.h / 2 },
  ];

  // 遠い候補を先に返す（SVG範囲外も可）
  const candidates = [...base2, ...base];
  return candidates;
}

/** バッジ方向へ向かう矩形の外周上アンカー点 */
function rectEdgeAnchorToward(rect: Rect, tx: number, ty: number): { x: number; y: number } {
  // Rect中心からターゲット方向の交点を概算
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;

  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };

  // 長方形の境界に到達するスケールを計算
  const tVals: number[] = [];
  if (dx !== 0) {
    tVals.push((rect.x - cx) / dx); // 左辺
    tVals.push((rect.x + rect.w - cx) / dx); // 右辺
  }
  if (dy !== 0) {
    tVals.push((rect.y - cy) / dy); // 上辺
    tVals.push((rect.y + rect.h - cy) / dy); // 下辺
  }
  // 正の最小t（中心から外側方向）
  let t = Infinity;
  for (const tv of tVals) {
    if (tv > 0 && tv < t) t = tv;
  }
  if (!isFinite(t)) return { x: cx, y: cy };
  const ax = cx + dx * t;
  const ay = cy + dy * t;
  return { x: ax, y: ay };
}

export default function SvgClickAnnotator(): JSX.Element {
  // ローカルストレージからSVGマークアップを復元
  const [svgMarkup, setSvgMarkup] = useState<string>(() => {
    try {
      return localStorage.getItem('markly-svg-markup') || "";
    } catch (error) {
      console.warn('ローカルストレージからSVGマークアップを読み込めませんでした:', error);
      return "";
    }
  });
  const [parsedSvg, setParsedSvg] = useState<string | null>(null); // パース済みSVG
  const [annots, setAnnots] = useState<Annotation[]>([]);
  const [imgSize, setImgSize] = useState<Size | null>(null);
  const [highlightedElement, setHighlightedElement] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [selectedAnnotId, setSelectedAnnotId] = useState<string | null>(null);
  const [hoveredAnnotId, setHoveredAnnotId] = useState<string | null>(null);
  const [hoveredElement, setHoveredElement] = useState<{ element: SVGGraphicsElement; rect: Rect } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [resizeType, setResizeType] = useState<'corner' | 'horizontal' | 'vertical' | null>(null);
  const [resizeHandle, setResizeHandle] = useState<'nw' | 'ne' | 'sw' | 'se' | 'n' | 'e' | 's' | 'w' | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number; annotRect: Rect } | null>(null);
  const [mouseDownPos, setMouseDownPos] = useState<{ x: number; y: number; target: Element } | null>(null);
  
  // 無限キャンバス用の状態管理
  const [canvasTransform, setCanvasTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState<{ x: number; y: number; canvasX: number; canvasY: number } | null>(null);
  
  // Undo/Redo 履歴管理
  const [history, setHistory] = useState<Annotation[][]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

  const svgRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<SVGSVGElement | null>(null);
  // 内側ドラッグの遅延開始用（クリックは透過、移動でドラッグ開始）
  const innerDragRef = useRef<{ id: string | null; startX: number; startY: number; dragging: boolean }>({ id: null, startX: 0, startY: 0, dragging: false });
  const canvasRef = useRef<HTMLDivElement | null>(null);

  // 最新状態を参照するためのrefs（グローバルイベント内で使用）
  const isPanningRef = useRef(isPanning);
  const panStartRef = useRef<null | { x: number; y: number; canvasX: number; canvasY: number }>(panStart);
  const canvasTransformRef = useRef(canvasTransform);
  const mouseDownPosRef = useRef(mouseDownPos);
  const selectedAnnotIdRef = useRef(selectedAnnotId);
  const annotsRef = useRef(annots);

  // オーバーレイSVGを元SVGのクライアント領域に同期
  useLayoutEffect(() => {
    const container = svgRef.current;
    const overlay = overlayRef.current as SVGSVGElement | null;
    if (!container || !overlay) return;

    const update = () => {
      const root = container.querySelector('svg:not([data-annot-ignore="true"])') as SVGSVGElement | null;
      if (!root) return;
      const cbr = container.getBoundingClientRect();
      const rbr = root.getBoundingClientRect();
      // コンテナ内での相対位置とサイズに合わせる
      overlay.style.position = 'absolute';
      overlay.style.left = `${rbr.left - cbr.left}px`;
      overlay.style.top = `${rbr.top - cbr.top}px`;
      overlay.style.width = `${rbr.width}px`;
      overlay.style.height = `${rbr.height}px`;
      overlay.setAttribute('viewBox', `0 0 ${root.viewBox.baseVal.width} ${root.viewBox.baseVal.height}`);
      const par = root.getAttribute('preserveAspectRatio') || 'xMidYMid meet';
      overlay.setAttribute('preserveAspectRatio', par);
    };

    update();
    window.addEventListener('resize', update);
    const ro = new ResizeObserver(update);
    ro.observe(container);
    const root = container.querySelector('svg:not([data-annot-ignore="true"])');
    if (root) ro.observe(root);
    return () => {
      window.removeEventListener('resize', update);
      ro.disconnect();
    };
  }, []);

  // 状態とrefsの同期
  useEffect(() => { isPanningRef.current = isPanning; }, [isPanning]);
  useEffect(() => { panStartRef.current = panStart; }, [panStart]);
  useEffect(() => { canvasTransformRef.current = canvasTransform; }, [canvasTransform]);
  useEffect(() => { mouseDownPosRef.current = mouseDownPos; }, [mouseDownPos]);
  useEffect(() => { selectedAnnotIdRef.current = selectedAnnotId; }, [selectedAnnotId]);
  useEffect(() => { annotsRef.current = annots; }, [annots]);

  // SVGマークアップをローカルストレージに保存
  useEffect(() => {
    try {
      localStorage.setItem('markly-svg-markup', svgMarkup);
    } catch (error) {
      console.warn('ローカルストレージにSVGマークアップを保存できませんでした:', error);
    }
  }, [svgMarkup]);

  // パンニング用のグローバルマウスイベントハンドラー（最新状態はrefsから参照）
  useEffect(() => {
    const handleGlobalMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return; // 左クリックのみ
      const target = e.target as Element;
      const isCanvasBackground = target.id === 'infinite-canvas' || target.closest('#infinite-canvas') === target;
      const isSvgElement = target.closest('svg') && !target.closest('#infinite-canvas');
      const isAnnotationElement = target.closest('[data-annotation-id]') || target.hasAttribute('data-annotation-id');
      if (isCanvasBackground && !isSvgElement && !isAnnotationElement) {
        e.preventDefault();
        setIsPanning(true);
        const ct = canvasTransformRef.current;
        setPanStart({ x: e.clientX, y: e.clientY, canvasX: ct.x, canvasY: ct.y });
      }
    };

    const handleGlobalMouseMove = (e: MouseEvent) => {
      if (isPanningRef.current && panStartRef.current) {
        const start = panStartRef.current;
        const deltaX = e.clientX - start.x;
        const deltaY = e.clientY - start.y;
        setCanvasTransform(prev => ({ x: start.canvasX + deltaX, y: start.canvasY + deltaY, scale: prev.scale }));
      }
    };

    const handleGlobalMouseUp = () => {
      if (isPanningRef.current) {
        setIsPanning(false);
        setPanStart(null);
      }
    };

    document.addEventListener('mousedown', handleGlobalMouseDown);
    document.addEventListener('mousemove', handleGlobalMouseMove);
    document.addEventListener('mouseup', handleGlobalMouseUp);
    return () => {
      document.removeEventListener('mousedown', handleGlobalMouseDown);
      document.removeEventListener('mousemove', handleGlobalMouseMove);
      document.removeEventListener('mouseup', handleGlobalMouseUp);
    };
  }, []);

  // 注釈用のクリック判定（最新状態はrefsから参照）
  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      // 左クリック以外は処理しない
      if (e.button !== 0) return;
      
      const target = e.target as Element;
      console.log('🖱️ マウスダウン:', target.tagName, target);

      // 注釈UI（オーバーレイ）上のクリックは新規作成対象外
      if ((target as Element).closest('[data-annot-ignore="true"]')) {
        console.log('🚫 オーバーレイ(UI)上のクリックは注釈作成対象外');
        setMouseDownPos(null);
        return;
      }
      
      // 空白エリア（パンニング対象）の場合はスキップ
      const isCanvasBackground = target.id === 'infinite-canvas' || 
                                target.closest('#infinite-canvas') === target;
      const isSvgElement = target.closest('svg') && !target.closest('#infinite-canvas');
      const isAnnotationElement = target.closest('[data-annotation-id]') || 
                                 target.hasAttribute('data-annotation-id');
      
      console.log('🔍 要素判定:', {
        isCanvasBackground,
        isSvgElement,
        isAnnotationElement,
        targetId: target.id,
        targetClass: target.className
      });
      
      if (isCanvasBackground && !isSvgElement && !isAnnotationElement) {
        // パンニング対象だが、選択解除のためにマウス位置は記録する
        console.log('🎯 キャンバス背景クリック - 選択解除予定');
      }
      
      setMouseDownPos({ x: e.clientX, y: e.clientY, target: e.target as Element });
    };

    const handleMouseUp = (e: MouseEvent) => {
      // 左クリック以外は処理しない
      if (e.button !== 0) return;

      // 注釈UI（オーバーレイ）上のクリックは新規作成対象外
      if ((e.target as Element)?.closest?.('[data-annot-ignore="true"]')) {
        console.log('🚫 オーバーレイ(UI)上のクリックは注釈作成対象外（MouseUp）');
        setMouseDownPos(null);
        return;
      }
      
      // パンニング中の場合はクリック処理をスキップ
      if (isPanningRef.current) {
        console.log('🚫 パンニング中のためクリック処理をスキップ');
        setMouseDownPos(null);
        return;
      }
      
      // マウスダウン位置がない場合は処理しない
      const md = mouseDownPosRef.current;
      if (!md) {
        return;
      }
      
      // マウスダウンとマウスアップの距離を計算
      const distance = Math.sqrt(
        Math.pow(e.clientX - md.x, 2) + 
        Math.pow(e.clientY - md.y, 2)
      );
      
      console.log(`📏 マウス移動距離: ${distance.toFixed(1)}px`);
      
      // 移動距離が5px以下の場合のみクリックとして処理
      const CLICK_THRESHOLD = 5;
      if (distance > CLICK_THRESHOLD) {
        console.log(`❌ 移動距離が${CLICK_THRESHOLD}pxを超えているためクリック判定をスキップ`);
        setMouseDownPos(null);
        return;
      }
      
      // マウスダウンとマウスアップが同じ要素の場合のみ処理（属性ベース比較）
      const isSameElement = (el1: Element, el2: Element): boolean => {
        if (el1 === el2) return true; // 参照が同じ場合
        
        // SVG要素の場合、タグ名と主要属性で比較
        if (el1.tagName !== el2.tagName) return false;
        
        // 主要な識別属性をチェック
        const attrs = ['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points'];
        for (const attr of attrs) {
          if (el1.getAttribute(attr) !== el2.getAttribute(attr)) return false;
        }
        
        return true;
      };
      
      if (!e.target || !isSameElement(md.target, e.target as Element)) {
        console.log('❌ マウスダウンとマウスアップの要素が異なるためクリック判定をスキップ');
        console.log('  マウスダウン:', md.target);
        console.log('  マウスアップ:', e.target);
        setMouseDownPos(null);
        return;
      }
      
      console.log('✅ 有効なクリック判定 - 処理を実行');
      
      // 既存注釈のヒットテスト（オーバーレイは pointer-events: none なので手動で判定）
      // ただし、実際にSVGの図形がターゲットなら優先してそちらを処理（下の要素をクリック可能にする）
      const rawTarget = e.target as Element;
      const isSvgGraphics = rawTarget instanceof SVGGraphicsElement;
      if (!isSvgGraphics) {
        try {
          const svgContainer = svgRef.current;
          if (svgContainer) {
            const rootSvg = svgContainer.querySelector('svg');
            if (rootSvg) {
              const ctm = rootSvg.getScreenCTM();
              if (ctm) {
                const inv = ctm.inverse();
                const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(inv);
                const hit = annotsRef.current.find(a => p.x >= a.rect.x && p.x <= a.rect.x + a.rect.w && p.y >= a.rect.y && p.y <= a.rect.y + a.rect.h);
                if (hit) {
                  console.log('✅ 既存注釈の上をクリック: 新規作成せず選択に切り替え', hit.id);
                  setSelectedAnnotId(hit.id);
                  setMouseDownPos(null);
                  return;
                }
              }
            }
          }
        } catch (err) {
          console.warn('ヒットテスト中に問題が発生しました:', err);
        }
      }

      // SVG要素をクリックした場合、注釈を追加
      const target = e.target as Element;
      console.log('🎯 クリック対象:', target.tagName, target);
      
      // data-annot-ignore属性がある要素は無視（オーバーレイSVGなど）
      if (target.hasAttribute && target.hasAttribute('data-annot-ignore')) {
        console.log('🚫 data-annot-ignore属性があるため処理をスキップ');
        setSelectedAnnotId(null);
        setMouseDownPos(null);
        return;
      }
      
      // 注釈枠の要素をクリックした場合の処理
      const annotationElement = target.closest('[data-annotation-id]');
      if (annotationElement) {
        const annotationId = annotationElement.getAttribute('data-annotation-id');
        console.log('🎯 注釈枠クリック:', annotationId);
        
        // 注釈枠をクリックした場合は選択状態を設定（同じ枠でも選択状態を維持）
        console.log('✅ 注釈枠を選択:', annotationId);
        setSelectedAnnotId(annotationId);
        setMouseDownPos(null);
        return;
      }
      
      // 選択中の注釈枠以外をクリックした場合は選択解除
      const clickedAnnotationElement = target.closest('[data-annotation-id]');
      const clickedAnnotationId = clickedAnnotationElement?.getAttribute('data-annotation-id');
      
      // 選択中の注釈枠がある場合
      if (selectedAnnotIdRef.current) {
        // クリックした要素が選択中の注釈枠と異なる場合は選択解除
        if (clickedAnnotationId !== selectedAnnotIdRef.current) {
          console.log('🎯 選択中の注釈枠以外をクリック - 選択解除');
          setSelectedAnnotId(null);
          // 他の注釈枠をクリックした場合は、その注釈枠を選択
          if (clickedAnnotationId) {
            console.log('✅ 別の注釈枠を選択:', clickedAnnotationId);
            setSelectedAnnotId(clickedAnnotationId);
          }
          setMouseDownPos(null);
          return;
        }
      }
      
      if (target instanceof SVGGraphicsElement) {
        console.log('✅ SVGGraphicsElement確認済み - addAnnotation呼び出し');
        addAnnotation(target);
      } else {
        console.log('❌ SVGGraphicsElementではありません - 選択解除');
        setSelectedAnnotId(null);
      }
      
      setMouseDownPos(null);
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  // SVG のパース処理（React流に変更）
  const parseSvg = useCallback(() => {
    try {
      if (!svgMarkup.trim()) {
        setParsedSvg(null);
        setImgSize(null);
        setAnnots([]); // 注釈もクリア
        return;
      }

      const container = document.createElement("div");
      container.innerHTML = svgMarkup.trim();
      const svg = container.querySelector("svg");
      if (!svg) {
        console.warn("SVG要素が見つかりません。正しいSVGコードを入力してください。");
        setParsedSvg(null);
        setImgSize(null);
        return;
      }
      
      console.log('SVG要素が見つかりました:', svg.tagName);

      // viewBoxからサイズを取得
      const viewBox = svg.getAttribute("viewBox");
      const width = svg.getAttribute("width");
      const height = svg.getAttribute("height");
      
      let imgWidth = 400;
      let imgHeight = 300;
      
      if (viewBox) {
        const [, , w, h] = viewBox.split(" ").map(Number);
        if (w > 0 && h > 0) {
          imgWidth = w;
          imgHeight = h;
        }
      } else if (width && height) {
        const w = parseFloat(width);
        const h = parseFloat(height);
        if (w > 0 && h > 0) {
          imgWidth = w;
          imgHeight = h;
        }
      }
      
      setImgSize({ width: imgWidth, height: imgHeight });
      setParsedSvg(svgMarkup.trim());
      console.log(`SVGサイズ: ${imgWidth} x ${imgHeight}`);
    } catch (error) {
      console.error("SVGのパース中にエラーが発生しました:", error);
      setParsedSvg(null);
      setImgSize(null);
    }
  }, [svgMarkup]);

  useEffect(() => {
    parseSvg();
  }, [parseSvg]);



  // React's onClick handler is now used instead of manual event listeners

  // 履歴に状態を保存
  const saveToHistory = useCallback((newAnnots: Annotation[]) => {
    setHistory(prev => {
      // 現在のインデックス以降の履歴を削除（新しい操作が行われた場合）
      const newHistory = prev.slice(0, historyIndex + 1);
      newHistory.push([...newAnnots]);
      // 履歴の最大数を制限（例：50個）
      return newHistory.slice(-50);
    });
    setHistoryIndex(prev => Math.min(prev + 1, 49));
  }, [historyIndex]);

  // Undo機能
  const undo = useCallback(() => {
    if (historyIndex > 0) {
      const prevState = history[historyIndex - 1];
      setAnnots([...prevState]);
      setHistoryIndex(prev => prev - 1);
      setSelectedAnnotId(null); // 選択状態をクリア
    }
  }, [history, historyIndex]);

  // Redo機能
  const redo = useCallback(() => {
    if (historyIndex < history.length - 1) {
      const nextState = history[historyIndex + 1];
      setAnnots([...nextState]);
      setHistoryIndex(prev => prev + 1);
      setSelectedAnnotId(null); // 選択状態をクリア
    }
  }, [history, historyIndex]);

  // 選択された注釈を削除
  const deleteSelectedAnnotation = useCallback(() => {
    if (!selectedAnnotId) return;
    
    setAnnots((prev) => {
      const newAnnots = prev.filter(a => a.id !== selectedAnnotId);
      // 履歴に保存
      saveToHistory(newAnnots);
      return newAnnots;
    });
    
    // 選択状態をクリア
    setSelectedAnnotId(null);
    console.log(`注釈を削除しました: ${selectedAnnotId}`);
  }, [selectedAnnotId, saveToHistory]);

  // キーボードショートカット
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((e.metaKey || e.ctrlKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        // 選択された注釈を削除
        if (selectedAnnotId) {
          e.preventDefault();
          deleteSelectedAnnotation();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [undo, redo, selectedAnnotId, deleteSelectedAnnotation]);

  // 注釈をクリックしたSVG要素に追加
  const addAnnotation = useCallback((target: SVGGraphicsElement) => {
    console.log('注釈追加対象:', target);
    
    try {
      console.log('クリックされたSVG要素:', target.tagName);
    
      // SVG要素を取得
      const svgContainer = svgRef.current;
      if (!svgContainer) {
        console.warn('SVGコンテナが見つかりません');
        return;
      }
      const rootSvg = svgContainer.querySelector('svg');
      if (!rootSvg) {
        console.warn('SVG要素が見つかりません');
        return;
      }

      // SVG要素の固有識別子を生成
      const elementId = getElementUniqueId(target);
      console.log(`🔍 クリックされた要素: ${target.tagName}, elementId: ${elementId}`);

      // ルートSVG参照
      const rect = getBBoxInRoot(target, rootSvg);
      if (!rect) {
        console.warn('要素の境界ボックスを取得できませんでした');
        return;
      }

      // 同じSVG要素に既に注釈があるかチェック（1対1対応を保証）
      setAnnots((prev) => {
        console.log(`📋 現在の注釈一覧:`, prev.map(a => `${a.order}: ${a.elementType} (elementId: ${a.elementId})`));
        const existingAnnot = prev.find(a => a.elementId === elementId);
        
        if (existingAnnot) {
          console.log(`❌ この要素は既に注釈が付いています (elementId: ${elementId})`);
          // 既存の注釈を選択状態にして、ユーザーに分かりやすくする
          setSelectedAnnotId(existingAnnot.id);
          return prev; // 変更なし
        }

        console.log(`✅ 新しい注釈を作成します (elementId: ${elementId})`);

        const next: Annotation = {
          id: createId(),
          rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
          order: prev.length + 1,
          elementType: target.tagName,
          targetSelector: target.tagName,
          elementId: elementId,
        };
        const newAnnots = [...prev, next];
        
        console.log(`注釈を追加しました: ${target.tagName} (${rect.x.toFixed(1)}, ${rect.y.toFixed(1)})`);
        console.log('現在の注釈一覧:', newAnnots.map(a => `${a.order}: ${a.elementType} (${a.rect.x}, ${a.rect.y})`));
        
        // 履歴に保存
        saveToHistory(newAnnots);
        
        return newAnnots;
      });
      
      // ハイライト表示
      setHighlightedElement(rect);
      setTimeout(() => setHighlightedElement(null), 300);
    } catch (error) {
      console.error("注釈追加中にエラーが発生しました:", error);
    }
  }, [saveToHistory]);

  // 注釈選択ハンドラー
  const handleAnnotationClick = useCallback((annotId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedAnnotId(annotId);
  }, []);

  // ドラッグ開始ハンドラー
  const handleDragStart = useCallback((annotId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const annot = annots.find(a => a.id === annotId);
    if (!annot) return;
    
    setIsDragging(true);
    setSelectedAnnotId(annotId);
    setHoveredElement(null); // ドラッグ開始時にホバー状態をクリア
    setDragStart({
      x: e.nativeEvent.clientX,
      y: e.nativeEvent.clientY,
      annotRect: annots.find(a => a.id === annotId)?.rect || { x: 0, y: 0, w: 0, h: 0 }
    });
  }, [annots]);

  // ドラッグ中ハンドラー
  const handleMouseMove = useCallback((e: MouseEvent) => {
    if ((!isDragging && !isResizing) || !dragStart || !selectedAnnotId) return;
    
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    
    // SVG座標系での移動量を計算（元のviewBoxに対応）
    const svgContainer = svgRef.current;
    if (!svgContainer || !imgSize) return;
    
    const containerRect = svgContainer.getBoundingClientRect();
    
    // 元のSVGサイズ
    const originalViewBoxWidth = imgSize.width;
    const originalViewBoxHeight = imgSize.height;
    
    // 画面座標からSVG座標への変換倍率
    const scaleX = originalViewBoxWidth / containerRect.width;
    const scaleY = originalViewBoxHeight / containerRect.height;
    
    const svgDx = dx * scaleX;
    const svgDy = dy * scaleY;
    
    setAnnots(prev => prev.map(a => 
      a.id === selectedAnnotId 
        ? { 
            ...a, 
            rect: isDragging 
              ? {
                  ...a.rect,
                  x: dragStart.annotRect.x + svgDx,
                  y: dragStart.annotRect.y + svgDy
                }
              : isResizing
              ? (() => {
                  const minSize = 10;
                  const originalRect = dragStart.annotRect;
                  
                  if (resizeType === 'corner') {
                    // 角のハンドル: アスペクト比固定でリサイズ
                    const aspectRatio = originalRect.w / originalRect.h;
                    
                    if (resizeHandle === 'nw') {
                      // 左上角: 左上が移動、右下は固定
                      const newW = Math.max(minSize, originalRect.w - svgDx);
                      const newH = newW / aspectRatio;
                      return {
                        ...a.rect,
                        x: originalRect.x + originalRect.w - newW,
                        y: originalRect.y + originalRect.h - newH,
                        w: newW,
                        h: Math.max(minSize, newH)
                      };
                    } else if (resizeHandle === 'ne') {
                      // 右上角: 右上が移動、左下は固定
                      const newW = Math.max(minSize, originalRect.w + svgDx);
                      const newH = newW / aspectRatio;
                      return {
                        ...a.rect,
                        y: originalRect.y + originalRect.h - newH,
                        w: newW,
                        h: Math.max(minSize, newH)
                      };
                    } else if (resizeHandle === 'sw') {
                      // 左下角: 左下が移動、右上は固定
                      const newW = Math.max(minSize, originalRect.w - svgDx);
                      const newH = newW / aspectRatio;
                      return {
                        ...a.rect,
                        x: originalRect.x + originalRect.w - newW,
                        w: newW,
                        h: Math.max(minSize, newH)
                      };
                    } else if (resizeHandle === 'se') {
                      // 右下角: 右下が移動、左上は固定
                      const newW = Math.max(minSize, originalRect.w + svgDx);
                      const newH = newW / aspectRatio;
                      return {
                        ...a.rect,
                        w: newW,
                        h: Math.max(minSize, newH)
                      };
                    }
                  } else if (resizeType === 'horizontal') {
                    // 横方向の辺のハンドル
                    if (resizeHandle === 'w') {
                      // 左辺: 左辺が移動、右辺は固定
                      const newW = Math.max(minSize, originalRect.w - svgDx);
                      return {
                        ...a.rect,
                        x: originalRect.x + originalRect.w - newW,
                        w: newW
                      };
                    } else if (resizeHandle === 'e') {
                      // 右辺: 右辺が移動、左辺は固定
                      return {
                        ...a.rect,
                        w: Math.max(minSize, originalRect.w + svgDx)
                      };
                    }
                  } else if (resizeType === 'vertical') {
                    // 縦方向の辺のハンドル
                    if (resizeHandle === 'n') {
                      // 上辺: 上辺が移動、下辺は固定
                      const newH = Math.max(minSize, originalRect.h - svgDy);
                      return {
                        ...a.rect,
                        y: originalRect.y + originalRect.h - newH,
                        h: newH
                      };
                    } else if (resizeHandle === 's') {
                      // 下辺: 下辺が移動、上辺は固定
                      return {
                        ...a.rect,
                        h: Math.max(minSize, originalRect.h + svgDy)
                      };
                    }
                  }
                  
                  // フォールバック: 従来の動作
                  return {
                    ...a.rect,
                    w: Math.max(minSize, originalRect.w + svgDx),
                    h: Math.max(minSize, originalRect.h + svgDy)
                  };
                })()
              : a.rect
          }
        : a
    ));
  }, [isDragging, isResizing, dragStart, selectedAnnotId, imgSize, resizeType, resizeHandle]);

  // ドラッグ終了ハンドラー
  const handleMouseUp = useCallback(() => {
    if (isDragging || isResizing) {
      // ドラッグ・リサイズ操作完了時に履歴を保存
      setAnnots(currentAnnots => {
        saveToHistory(currentAnnots);
        return currentAnnots;
      });
    }
    setIsDragging(false);
    setIsResizing(false);
    setResizeType(null); // リサイズタイプをリセット
    setResizeHandle(null); // リサイズハンドルをリセット
    setDragStart(null);
  }, [isDragging, isResizing, saveToHistory]);

  // グローバルマウスイベントの設定
  useEffect(() => {
    if (isDragging || isResizing) {
      // テキスト選択とドラッグを防ぐハンドラー
      const preventSelection = (e: Event) => {
        e.preventDefault();
        return false;
      };
      
      const preventDragStart = (e: DragEvent) => {
        e.preventDefault();
        return false;
      };
      
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      document.addEventListener('selectstart', preventSelection); // テキスト選択を防ぐ
      document.addEventListener('dragstart', preventDragStart); // ドラッグ開始を防ぐ
      
      return () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        document.removeEventListener('selectstart', preventSelection);
        document.removeEventListener('dragstart', preventDragStart);
      };
    }
  }, [isDragging, isResizing, handleMouseMove, handleMouseUp]);

  // 無限キャンバス: パン機能

  const handleCanvasPanMove = useCallback((e: MouseEvent) => {
    if (isPanning && panStart) {
      const dx = e.clientX - panStart.x;
      const dy = e.clientY - panStart.y;
      console.log('🔄 パン移動:', { dx, dy, isPanning, panStart });
      setCanvasTransform({
        ...canvasTransform,
        x: panStart.canvasX + dx,
        y: panStart.canvasY + dy
      });
    }
  }, [isPanning, panStart, canvasTransform]);

  const handleCanvasPanEnd = useCallback(() => {
    setIsPanning(false);
    setPanStart(null);
  }, []);

  // 無限キャンバス: ズーム機能（native wheel event用）
  const handleNativeWheelEvent = useCallback((e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      console.log('🖱️ ズーム:', { deltaY: e.deltaY, ctrlKey: e.ctrlKey });
      e.preventDefault();
      e.stopPropagation();
      
      const target = e.currentTarget as HTMLElement;
      const rect = target.getBoundingClientRect();
      
      // マウス位置（コンテナ基準）とコンテナ中心を計算
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const cx = rect.width / 2;
      const cy = rect.height / 2;

      // ズーム速度を調整（より細かく）
      const zoomFactor = e.deltaY > 0 ? 0.95 : 1.05;

      // 関数型アップデータで最新状態に基づき計算
      setCanvasTransform((prev) => {
        const nextScale = Math.max(0.1, Math.min(5, prev.scale * zoomFactor));
        if (nextScale === prev.scale) return prev;

        // ワールド座標に変換（中心基準レイアウトに合わせてcx, cyを差し引く）
        const worldX = (mouseX - cx - prev.x) / prev.scale;
        const worldY = (mouseY - cy - prev.y) / prev.scale;

        // 新しいスケールで同一点がマウス下に残るようにオフセットを再計算
        const nextX = (mouseX - cx) - worldX * nextScale;
        const nextY = (mouseY - cy) - worldY * nextScale;

        console.log('🔍 ズーム処理(中心基準):', {
          mousePos: { x: Math.round(mouseX * 100) / 100, y: Math.round(mouseY * 100) / 100 },
          containerCenter: { x: Math.round(cx * 100) / 100, y: Math.round(cy * 100) / 100 },
          worldPos: { x: Math.round(worldX * 100) / 100, y: Math.round(worldY * 100) / 100 },
          oldTransform: {
            x: Math.round(prev.x * 100) / 100,
            y: Math.round(prev.y * 100) / 100,
            scale: Math.round(prev.scale * 1000) / 1000
          },
          newTransform: {
            x: Math.round(nextX * 100) / 100,
            y: Math.round(nextY * 100) / 100,
            scale: Math.round(nextScale * 1000) / 1000
          },
          zoomFactor,
          deltaY: e.deltaY
        });

        return { x: nextX, y: nextY, scale: nextScale };
      });
    }
  }, []);

  // Native wheel event listener for zoom (to enable preventDefault)
  useEffect(() => {
    const canvasElement = canvasRef.current;
    if (!canvasElement) return;

    const handleWheel = (e: WheelEvent) => {
      handleNativeWheelEvent(e);
    };

    canvasElement.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      canvasElement.removeEventListener('wheel', handleWheel);
    };
  }, [handleNativeWheelEvent]);

  // パンのグローバルイベント設定
  useEffect(() => {
    if (isPanning) {
      document.addEventListener('mousemove', handleCanvasPanMove);
      document.addEventListener('mouseup', handleCanvasPanEnd);
      document.body.style.cursor = 'grabbing';
      
      return () => {
        document.removeEventListener('mousemove', handleCanvasPanMove);
        document.removeEventListener('mouseup', handleCanvasPanEnd);
        document.body.style.cursor = '';
      };
    }
  }, [isPanning, handleCanvasPanMove, handleCanvasPanEnd]);

  const sortAndRenumber = useCallback(() => {
    setAnnots((prev) => {
      const newAnnots = renumberByReadingOrder(prev);
      saveToHistory(newAnnots);
      return newAnnots;
    });
  }, [saveToHistory]);

  const clearAnnots = useCallback(() => {
    setAnnots((prev) => {
      if (prev.length > 0) {
        saveToHistory([]);
      }
      return [];
    });
  }, [saveToHistory]);

  // PNG書き出し（SVG→Canvas）
  const exportPNG = useCallback(() => {
    const svgContainer = svgRef.current;
    if (!svgContainer || !imgSize) return;
    const rootSvg = svgContainer.querySelector('svg');
    if (!rootSvg) return;

    try {
      // SVG → 画像 → canvas
      const xml = new XMLSerializer().serializeToString(rootSvg);
      const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);

    const img = new Image();
    img.onload = () => {
      const dpr = window.devicePixelRatio || 1;
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(imgSize.width * dpr);
      canvas.height = Math.round(imgSize.height * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.scale(dpr, dpr);
      ctx.drawImage(img, 0, 0, imgSize.width, imgSize.height); // 背景としてSVGを描く

      // 赤枠 & ナンバーを上描き
      const list = [...annots].sort((a, b) => a.order - b.order);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(220,38,38,1)";
      ctx.fillStyle = "rgba(220,38,38,1)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "bold 16px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial";

      list.forEach((a, idx) => {
        const n = idx + 1;
        ctx.strokeRect(a.rect.x, a.rect.y, a.rect.w, a.rect.h);
        const r = 12;
        const cx = a.rect.x - r - 4 < 0 ? a.rect.x + r + 4 : a.rect.x - r - 4;
        const cy = a.rect.y - r - 4 < 0 ? a.rect.y + r + 4 : a.rect.y - r - 4;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.fillText(String(n), cx, cy);
        ctx.fillStyle = "rgba(220,38,38,1)";
      });

        canvas.toBlob((png) => {
          if (!png) {
            console.error("PNG生成に失敗しました");
            URL.revokeObjectURL(url);
            return;
          }
          const dl = URL.createObjectURL(png);
          const a = document.createElement("a");
          a.href = dl;
          a.download = "markly-annotated.png";
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(dl);
          URL.revokeObjectURL(url);
        }, "image/png");
      };
      img.onerror = () => {
        console.error("SVG画像の読み込みに失敗しました");
        URL.revokeObjectURL(url);
      };
      img.src = url;
    } catch (error) {
      console.error("PNG書き出し中にエラーが発生しました:", error);
    }
  }, [annots, imgSize]);

  // オーバーレイSVGは元のSVGと同じviewBoxをそのまま使用

  return (
    <div style={{ 
      display: "flex", 
      height: "100vh", 
      fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      backgroundColor: "#f8fafc"
    }}>
      {/* 左パネル - ツール */}
      <div style={{
        width: "280px",
        backgroundColor: "#ffffff",
        borderRight: "1px solid #e2e8f0",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden"
      }}>
        {/* ヘッダー */}
        <div style={{
          padding: "1rem",
          borderBottom: "1px solid #e2e8f0",
          backgroundColor: "#ffffff"
        }}>
          <h1 style={{ 
            margin: 0, 
            fontSize: "1.25rem", 
            fontWeight: "600", 
            color: "#1e293b" 
          }}>
            🎯 Markly
          </h1>
          <p style={{ 
            margin: "0.25rem 0 0 0", 
            fontSize: "0.75rem", 
            color: "#64748b" 
          }}>
            SVG Annotation Tool
          </p>
        </div>
        
        {/* SVG入力エリア */}
        <div style={{ 
          padding: "1rem",
          borderBottom: "1px solid #e2e8f0"
        }}>
          <label style={{ 
            display: "block", 
            fontSize: "0.875rem", 
            fontWeight: "500", 
            color: "#374151",
            marginBottom: "0.5rem"
          }}>
            SVG コード
          </label>
          <textarea
            value={svgMarkup}
            onChange={(e) => setSvgMarkup(e.target.value)}
            placeholder="<svg>...</svg>"
            style={{ 
              width: "100%", 
              height: "120px",
              padding: "0.5rem",
              border: "1px solid #d1d5db",
              borderRadius: "4px",
              fontSize: "0.75rem",
              fontFamily: "Monaco, 'Cascadia Code', monospace",
              resize: "vertical"
            }}
          />
          <button 
            type="button" 
            onClick={parseSvg} 
            style={{
              width: "100%",
              marginTop: "0.5rem",
              padding: "0.5rem",
              backgroundColor: "#3b82f6",
              color: "white",
              border: "none",
              borderRadius: "4px",
              fontSize: "0.875rem",
              fontWeight: "500",
              cursor: "pointer"
            }}
          >
            📥 読み込み
          </button>
        </div>
        
        {/* ツールバー */}
        <div style={{ 
          padding: "1rem",
          borderBottom: "1px solid #e2e8f0"
        }}>
          <div style={{ 
            display: "grid", 
            gridTemplateColumns: "1fr 1fr", 
            gap: "0.5rem" 
          }}>
            <button 
              type="button" 
              onClick={undo} 
              disabled={historyIndex <= 0} 
              title="Ctrl+Z"
              style={{
                padding: "0.5rem",
                border: "1px solid #d1d5db",
                borderRadius: "4px",
                backgroundColor: historyIndex <= 0 ? "#f9fafb" : "#ffffff",
                color: historyIndex <= 0 ? "#9ca3af" : "#374151",
                fontSize: "0.75rem",
                cursor: historyIndex <= 0 ? "not-allowed" : "pointer"
              }}
            >
              ↶ 元に戻す
            </button>
            <button 
              type="button" 
              onClick={redo} 
              disabled={historyIndex >= history.length - 1} 
              title="Ctrl+Y"
              style={{
                padding: "0.5rem",
                border: "1px solid #d1d5db",
                borderRadius: "4px",
                backgroundColor: historyIndex >= history.length - 1 ? "#f9fafb" : "#ffffff",
                color: historyIndex >= history.length - 1 ? "#9ca3af" : "#374151",
                fontSize: "0.75rem",
                cursor: historyIndex >= history.length - 1 ? "not-allowed" : "pointer"
              }}
            >
              ↷ やり直し
            </button>
            <button 
              type="button" 
              onClick={sortAndRenumber} 
              disabled={annots.length === 0}
              style={{
                padding: "0.5rem",
                border: "1px solid #d1d5db",
                borderRadius: "4px",
                backgroundColor: annots.length === 0 ? "#f9fafb" : "#ffffff",
                color: annots.length === 0 ? "#9ca3af" : "#374151",
                fontSize: "0.75rem",
                cursor: annots.length === 0 ? "not-allowed" : "pointer"
              }}
            >
              🔢 再採番
            </button>
            <button 
              type="button" 
              onClick={exportPNG} 
              disabled={!imgSize}
              style={{
                padding: "0.5rem",
                border: "1px solid #d1d5db",
                borderRadius: "4px",
                backgroundColor: !imgSize ? "#f9fafb" : "#ffffff",
                color: !imgSize ? "#9ca3af" : "#374151",
                fontSize: "0.75rem",
                cursor: !imgSize ? "not-allowed" : "pointer"
              }}
            >
              💾 PNG
            </button>
          </div>
          <button 
            type="button" 
            onClick={clearAnnots} 
            disabled={annots.length === 0}
            style={{
              width: "100%",
              marginTop: "0.5rem",
              padding: "0.5rem",
              backgroundColor: annots.length === 0 ? "#f9fafb" : "#ef4444",
              color: annots.length === 0 ? "#9ca3af" : "white",
              border: "none",
              borderRadius: "4px",
              fontSize: "0.75rem",
              cursor: annots.length === 0 ? "not-allowed" : "pointer"
            }}
          >
            🗑️ 注釈クリア
          </button>
        </div>
      </div>
      
      {/* 中央パネル - キャンバス */}
      <div style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden"
      }}>
        {/* キャンバスヘッダー */}
        <div style={{
          padding: "0.75rem 1rem",
          backgroundColor: "#ffffff",
          borderBottom: "1px solid #e2e8f0",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between"
        }}>
          <span style={{ fontSize: "0.875rem", color: "#64748b" }}>
            キャンバス
          </span>
          {imgSize && (
            <span style={{ fontSize: "0.75rem", color: "#9ca3af" }}>
              {imgSize.width} × {imgSize.height}
            </span>
          )}
        </div>
        
        {/* 無限キャンバスエリア */}
        <div 
          id="infinite-canvas"
          style={{
            flex: 1,
            backgroundColor: "#f8fafc",
            position: "relative",
            overflow: "visible",
            cursor: isPanning ? 'grabbing' : 'grab',
            backgroundImage: `
              radial-gradient(circle, #e2e8f0 1px, transparent 1px)
            `,
            backgroundSize: `${20 * canvasTransform.scale}px ${20 * canvasTransform.scale}px`,
            backgroundPosition: `${canvasTransform.x}px ${canvasTransform.y}px`,
            minHeight: "400px"
          }}
          ref={canvasRef}
          onClick={(e) => {
            // キャンバス背景をクリックした場合は選択解除
            if (e.target === e.currentTarget) {
              console.log('🎯 キャンバス背景クリック - 選択解除');
              setSelectedAnnotId(null);
            }
          }}
        >
          {/* 無限キャンバス上のSVGコンテンツ */}
          <div style={{ 
            position: "absolute",
            left: "50%",
            top: "50%",
            transform: `translate(-50%, -50%) translate(${canvasTransform.x}px, ${canvasTransform.y}px) scale(${canvasTransform.scale})`,
            transformOrigin: "center center",
            transition: isPanning ? 'none' : 'transform 0.1s ease-out',
            pointerEvents: isPanning ? 'none' : 'auto'
          }}>
          {!parsedSvg ? (
            <div style={{ 
              padding: "3rem", 
              textAlign: "center", 
              color: "#9ca3af", 
              border: "2px dashed #d1d5db", 
              borderRadius: "8px",
              height: "calc(100% - 6rem)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "1.125rem"
            }}>
              SVGを読み込んでください
            </div>
          ) : (
            <div style={{ 
              position: "relative", 
              display: "flex", 
              justifyContent: "center", 
              alignItems: "flex-start",
              minHeight: "100%",
              overflow: "visible"
            }}>
              <div style={{ position: "relative", display: "inline-block", lineHeight: 0, overflow: "visible" }}>
            <div
              ref={svgRef}
              dangerouslySetInnerHTML={{ __html: parsedSvg }}
              style={{ 
                width: "100%", 
                height: "auto", 
                display: "block", 
                margin: 0, 
                padding: 0,
                userSelect: isDragging || isResizing ? "none" : "auto", // ドラッグ中はテキスト選択を無効化
                WebkitUserSelect: isDragging || isResizing ? "none" : "auto", // Safari対応
                MozUserSelect: isDragging || isResizing ? "none" : "auto", // Firefox対応
                pointerEvents: isPanning ? 'none' : 'auto' // パンニング中はSVGのイベントを無効化
              }}
              onMouseMove={(e) => {
                // ドラッグ・リサイズ中はホバー検出を無効化
                if (isDragging || isResizing) {
                  console.log('🚫 ドラッグ・リサイズ中のためホバー検出をスキップ');
                  return;
                }
                
                const target = e.target as Element;
                console.log('👆 マウス移動:', target.tagName, target);
                
                if (target instanceof SVGGraphicsElement) {
                  console.log('✅ SVG要素検出:', target.tagName);
                  
                  // 既に注釈がある要素かチェック
                  const svgContainer = svgRef.current;
                  if (!svgContainer) return;
                  const rootSvg = svgContainer.querySelector('svg');
                  if (!rootSvg) return;
                  
                  // SVG要素の固有識別子を生成
                  const elementId = getElementUniqueId(target);
                  console.log('🔍 要素ID:', elementId);
                  
                  const rect = getBBoxInRoot(target, rootSvg);
                  if (rect) {
                    const hasAnnotation = annots.some(a => a.elementId === elementId);
                    console.log(`📋 注釈チェック: ${hasAnnotation ? '既存注釈あり' : '未注釈'}`);
                    
                    // 注釈がない要素のみホバー表示
                    if (!hasAnnotation) {
                      console.log('🟢 未注釈要素 - ホバー表示');
                      setHoveredElement({ element: target, rect });
                    } else {
                      console.log('🔴 既存注釈あり - ホバー非表示');
                      setHoveredElement(null);
                    }
                  }
                } else {
                  setHoveredElement(null);
                }
              }}
              onMouseLeave={() => {
                setHoveredElement(null);
              }}
            />
            
            {/* ルートSVG座標系に重ねるオーバーレイ - 元のSVGと同じviewBoxを使用 */}
            {imgSize && (
              <svg
                viewBox={`0 0 ${imgSize.width} ${imgSize.height}`}
                width="100%"
                height="100%"
                preserveAspectRatio="xMidYMid meet"
                data-annot-ignore="true"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  pointerEvents: 'auto',
                  overflow: 'visible',
                  zIndex: 10,
                }}
                ref={overlayRef as React.RefObject<SVGSVGElement>}
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    // オリジナルのイベントが document 側の判定(useEffect)に届くと
                    // data-annot-ignore によって注釈作成が抑止されるため、ここで止める
                    e.stopPropagation();
                    const el = e.currentTarget as SVGSVGElement;
                    // 一時的にオーバーレイを無効化して背面要素を特定し、mousedown を転送
                    el.style.pointerEvents = 'none';
                    const below = document.elementFromPoint(e.clientX, e.clientY) as Element | null;
                    if (below) {
                      // PointerEvent + MouseEvent の両方を転送（環境差対応）
                      const pCommon: PointerEventInit = {
                        bubbles: true,
                        cancelable: true,
                        pointerId: 1,
                        pointerType: 'mouse',
                        clientX: e.clientX,
                        clientY: e.clientY,
                      };
                      below.dispatchEvent(new PointerEvent('pointerdown', pCommon));
                      const down = new MouseEvent('mousedown', {
                        bubbles: true,
                        cancelable: true,
                        view: window,
                        clientX: e.clientX,
                        clientY: e.clientY,
                      });
                      below.dispatchEvent(down);
                    }
                    requestAnimationFrame(() => { el.style.pointerEvents = 'auto'; });
                  }
                }}
                onMouseDown={(e) => {
                  if (e.target === e.currentTarget) {
                    // mousedown も明示的に止める（document のグローバルハンドラ対策）
                    e.stopPropagation();
                    const el = e.currentTarget as SVGSVGElement;
                    el.style.pointerEvents = 'none';
                    const below = document.elementFromPoint(e.clientX, e.clientY) as Element | null;
                    if (below) {
                      const pCommon: PointerEventInit = {
                        bubbles: true,
                        cancelable: true,
                        pointerId: 1,
                        pointerType: 'mouse',
                        clientX: e.clientX,
                        clientY: e.clientY,
                      };
                      below.dispatchEvent(new PointerEvent('pointerdown', pCommon));
                      below.dispatchEvent(new MouseEvent('mousedown', {
                        bubbles: true,
                        cancelable: true,
                        view: window,
                        clientX: e.clientX,
                        clientY: e.clientY,
                      }));
                    }
                    requestAnimationFrame(() => { el.style.pointerEvents = 'auto'; });
                  }
                }}
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    // 背景クリックも同様に伝播を止めて、合成イベントに委譲
                    e.stopPropagation();
                    const el = e.currentTarget as SVGSVGElement;
                    // 一時的にオーバーレイを無効化して背面要素を特定し、mousedown を転送
                    el.style.pointerEvents = 'none';
                    const below = document.elementFromPoint(e.clientX, e.clientY) as Element | null;
                    if (below) {
                      const common = {
                        bubbles: true,
                        cancelable: true,
                        view: window,
                        clientX: e.clientX,
                        clientY: e.clientY,
                      } as const;
                      const pCommon: PointerEventInit = {
                        bubbles: true,
                        cancelable: true,
                        pointerId: 1,
                        pointerType: 'mouse',
                        clientX: e.clientX,
                        clientY: e.clientY,
                      };
                      below.dispatchEvent(new PointerEvent('pointerdown', pCommon));
                      below.dispatchEvent(new MouseEvent('mousedown', common));
                      below.dispatchEvent(new PointerEvent('pointerup', pCommon));
                      below.dispatchEvent(new MouseEvent('mouseup', common));
                      below.dispatchEvent(new PointerEvent('click', pCommon));
                      below.dispatchEvent(new MouseEvent('click', common));
                    }
                    requestAnimationFrame(() => { el.style.pointerEvents = 'auto'; });
                  }
                }}
                onMouseUp={(e) => {
                  if (e.target === e.currentTarget) {
                    // mouseup も止めて背面へ
                    e.stopPropagation();
                    const el = e.currentTarget as SVGSVGElement;
                    el.style.pointerEvents = 'none';
                    const below = document.elementFromPoint(e.clientX, e.clientY) as Element | null;
                    if (below) {
                      const common = {
                        bubbles: true,
                        cancelable: true,
                        view: window,
                        clientX: e.clientX,
                        clientY: e.clientY,
                      } as const;
                      const pCommon: PointerEventInit = {
                        bubbles: true,
                        cancelable: true,
                        pointerId: 1,
                        pointerType: 'mouse',
                        clientX: e.clientX,
                        clientY: e.clientY,
                      };
                      below.dispatchEvent(new PointerEvent('pointerup', pCommon));
                      below.dispatchEvent(new MouseEvent('mouseup', common));
                    }
                    requestAnimationFrame(() => { el.style.pointerEvents = 'auto'; });
                  }
                }}
                onMouseMove={(e) => {
                  // ドラッグ・リサイズ中はホバー検出を無効化
                  if (isDragging || isResizing) {
                    console.log('オーバーレイ: ドラッグ・リサイズ中のためホバー検出をスキップ');
                    return;
                  }
                  
                  console.log('オーバーレイでマウス移動');
                  
                  // オーバーレイ背景でのマウス移動の場合、下のSVG要素を探す
                  if (e.target === e.currentTarget) {
                    // 一時的にオーバーレイを非表示にして下の要素を取得
                    e.currentTarget.style.pointerEvents = 'none';
                    const elementBelow = document.elementFromPoint(e.clientX, e.clientY);
                    e.currentTarget.style.pointerEvents = 'auto'; // 元に戻す
                    
                    console.log('下のホバー要素:', elementBelow?.tagName, elementBelow);
                    
                    if (elementBelow && elementBelow instanceof SVGGraphicsElement) {
                      console.log('下のSVG要素でホバー処理');
                      
                      // 既に注釈がある要素かチェック
                      const svgContainer = svgRef.current;
                      if (!svgContainer) return;
                      // オリジナルのルートSVGを取得（オーバーレイは除外）
                      const rootSvg = svgContainer.querySelector('svg:not([data-annot-ignore="true"])') as SVGSVGElement | null;
                      if (!rootSvg) return;
                      
                      // SVG要素の固有識別子を生成
                      const elementId = getElementUniqueId(elementBelow);
                      console.log('下の要素ID:', elementId);
                      
                      const rect = getBBoxInRoot(elementBelow, rootSvg);
                      if (rect) {
                        const hasAnnotation = annots.some(a => a.elementId === elementId);
                        console.log(`下の要素注釈チェック: ${hasAnnotation ? '既存注釈あり' : '未注釈'}`);
                        
                        // 注釈がない要素のみホバー表示
                        if (!hasAnnotation) {
                          console.log('下の未注釈要素 - ホバー表示');
                          setHoveredElement({ element: elementBelow, rect });
                        } else {
                          console.log('下の既存注釈あり - ホバー非表示');
                          setHoveredElement(null);
                        }
                      }
                    } else {
                      setHoveredElement(null);
                    }
                  }
                }}
              >
                {/* ハイライト表示 */}
                {highlightedElement && (
                  <rect
                    x={highlightedElement.x}
                    y={highlightedElement.y}
                    width={highlightedElement.w}
                    height={highlightedElement.h}
                    fill="rgba(59, 130, 246, 0.2)"
                    stroke="#3b82f6"
                    strokeWidth={3}
                    rx={2}
                  />
                )}
          
          {/* ホバー時の仮枠表示（未注釈要素用） */}
          {hoveredElement && (
            <rect 
              x={hoveredElement.rect.x} 
              y={hoveredElement.rect.y} 
              width={hoveredElement.rect.w} 
              height={hoveredElement.rect.h} 
              fill="rgba(34, 197, 94, 0.1)" 
              stroke="#22c55e" 
              strokeWidth={2}
              strokeDasharray="5,5"
              rx={2}
              style={{ pointerEvents: "none" }}
            />
          )}
          
          {/* 注釈表示 */}
          {(() => {
            const occupiedBadges: Array<{ x: number; y: number; r: number }> = [];
            const sortedAnnots = [...annots].sort((a, b) => a.order - b.order);
            return sortedAnnots.map((a) => {
              const n = a.order; // 注釈番号
              const r = 12;
              const margin = 4; // さらに近づけて配置

              // バッジ位置を決定（矩形の外側、他バッジ/他注釈矩形と非交差）
              // まず「元SVGの外側」に出す候補を先頭に追加（最近傍の外周側）
              let outsideFirst: { x: number; y: number } | null = null;
              if (imgSize) {
                const rect = a.rect;
                const w = imgSize.width;
                const h = imgSize.height;
                // 矩形中心を基準に最近傍の外周を選ぶ
                const cxRect = rect.x + rect.w / 2;
                const cyRect = rect.y + rect.h / 2;
                const dLeft = cxRect;            // 0 からの距離
                const dRight = Math.max(0, w - cxRect);
                const dTop = cyRect;             // 0 からの距離
                const dBottom = Math.max(0, h - cyRect);
                const mOut = margin + 6; // 外側への余白
                const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
                const minD = Math.min(dLeft, dRight, dTop, dBottom);
                if (minD === dLeft) {
                  outsideFirst = { x: - (r + mOut), y: clamp(cyRect, 0, h) };
                } else if (minD === dRight) {
                  outsideFirst = { x: w + (r + mOut), y: clamp(cyRect, 0, h) };
                } else if (minD === dTop) {
                  outsideFirst = { x: clamp(cxRect, 0, w), y: - (r + mOut) };
                } else {
                  outsideFirst = { x: clamp(cxRect, 0, w), y: h + (r + mOut) };
                }
              }
              const baseCandidates = getBadgeCandidates(a.rect, r, margin);
              const candidates = outsideFirst ? [outsideFirst, ...baseCandidates] : baseCandidates;
              const othersRects = sortedAnnots.filter((o) => o.id !== a.id).map((o) => o.rect);
              let chosen = candidates[0] ?? { x: a.rect.x - r - 4, y: a.rect.y - r - 4 };
              for (const p of candidates) {
                const circle = { x: p.x, y: p.y, r };
                const hitsSelf = circleIntersectsRect(p.x, p.y, r, a.rect);
                const hitsOtherRects = othersRects.some((rect) => circleIntersectsRect(p.x, p.y, r, rect));
                const hitsBadges = occupiedBadges.some((b) => circlesOverlap(b, circle));
                if (!hitsSelf && !hitsOtherRects && !hitsBadges) {
                  chosen = p;
                  break;
                }
              }
              occupiedBadges.push({ ...chosen, r });

              const cx = chosen.x;
              const cy = chosen.y;
              const anchor = rectEdgeAnchorToward(a.rect, cx, cy);
              const isSelected = selectedAnnotId === a.id;
              const isHovered = hoveredAnnotId === a.id;

              // スタイルの決定: 選択 > ホバー > 通常
              // ドラッグ・リサイズ中は他の注釈のホバースタイルを無効化
              const effectiveIsHovered = isHovered && !isDragging && !isResizing;
              const strokeColor = isSelected ? "#3b82f6" : effectiveIsHovered ? "#f59e0b" : "#dc2626";
              const strokeWidth = isSelected ? 3 : effectiveIsHovered ? 2.5 : 2;
              const fillOpacity = effectiveIsHovered && !isSelected ? 0.1 : 0;

              return (
              <g key={a.id}>
                {/* メイン枠 - ドラッグ可能 */}
                <rect 
                  x={a.rect.x} 
                  y={a.rect.y} 
                  width={a.rect.w} 
                  height={a.rect.h} 
                  fill={isHovered && !isSelected ? "#f59e0b" : "none"} 
                  fillOpacity={fillOpacity}
                  stroke={strokeColor} 
                  strokeWidth={strokeWidth} 
                  // 枠線(stroke)は常にイベントを受ける（未選択時は選択、選択時はドラッグ/クリック処理）。内側は透過
                  style={{ cursor: "move" }}
                  pointerEvents={'stroke'}
                  data-annot-ignore="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleAnnotationClick(a.id, e);
                  }}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    handleDragStart(a.id, e);
                  }}
                  onMouseEnter={() => {
                    console.log(`🖱️ 注釈${n}の枠にマウスが入りました (id: ${a.id})`);
                    setHoveredAnnotId(a.id);
                  }}
                  onMouseLeave={() => {
                    console.log(`🖱️ 注釈${n}の枠からマウスが出ました`);
                    setHoveredAnnotId(null);
                  }}
                />
                
                {/* 内側ドラッグエリア: ドラッグ開始/クリック透過 */}
                {isSelected && (
                  <rect 
                    x={a.rect.x + strokeWidth} 
                    y={a.rect.y + strokeWidth} 
                    width={Math.max(0, a.rect.w - strokeWidth * 2)} 
                    height={Math.max(0, a.rect.h - strokeWidth * 2)} 
                    fill="transparent" 
                    style={{ cursor: "move", pointerEvents: 'auto' }}
                    data-annot-ignore="true"
                    onMouseDown={(e) => {
                      // しきい値を超えるまでドラッグ開始しない。クリックは透過。
                      e.stopPropagation();
                      innerDragRef.current = { id: a.id, startX: e.clientX, startY: e.clientY, dragging: false };
                      const move = (me: MouseEvent) => {
                        const s = innerDragRef.current;
                        if (!s.id || s.id !== a.id || s.dragging) return;
                        const dx = Math.abs(me.clientX - s.startX);
                        const dy = Math.abs(me.clientY - s.startY);
                        if (dx > 3 || dy > 3) {
                          // ドラッグ開始
                          innerDragRef.current.dragging = true;
                          handleDragStart(a.id, e);
                        }
                      };
                      const up = (ue: MouseEvent) => {
                        window.removeEventListener('mousemove', move, true);
                        window.removeEventListener('mouseup', up, true);
                        const s = innerDragRef.current;
                        const wasDragging = s.dragging;
                        innerDragRef.current = { id: null, startX: 0, startY: 0, dragging: false };
                        if (!wasDragging) {
                          // クリックとして背面へ透過
                          const overlay = overlayRef.current as unknown as SVGSVGElement | null;
                          if (overlay) overlay.style.pointerEvents = 'none';
                          const below = document.elementFromPoint(ue.clientX, ue.clientY) as Element | null;
                          if (below) {
                            const common = {
                              bubbles: true,
                              cancelable: true,
                              view: window,
                              clientX: ue.clientX,
                              clientY: ue.clientY,
                            } as const;
                            const pCommon: PointerEventInit = {
                              bubbles: true,
                              cancelable: true,
                              pointerId: 1,
                              pointerType: 'mouse',
                              clientX: ue.clientX,
                              clientY: ue.clientY,
                            };
                            below.dispatchEvent(new PointerEvent('pointerdown', pCommon));
                            below.dispatchEvent(new MouseEvent('mousedown', common));
                            below.dispatchEvent(new PointerEvent('pointerup', pCommon));
                            below.dispatchEvent(new MouseEvent('mouseup', common));
                            below.dispatchEvent(new PointerEvent('click', pCommon));
                            below.dispatchEvent(new MouseEvent('click', common));
                          }
                          if (overlay) requestAnimationFrame(() => { overlay.style.pointerEvents = 'auto'; });
                        }
                      };
                      window.addEventListener('mousemove', move, true);
                      window.addEventListener('mouseup', up, true);
                    }}
                  />
                )}
                
                {/* 選択時のリサイズハンドル */}
                {isSelected && (
                  <>
                    {/* 4つの角のリサイズハンドル - アスペクト比固定 */}
                    
                    {/* 左上角 */}
                    <rect
                      x={a.rect.x - 4}
                      y={a.rect.y - 4}
                      width={8}
                      height={8}
                      fill="#3b82f6"
                      stroke="#fff"
                      strokeWidth={1}
                      style={{ cursor: "nw-resize", pointerEvents: 'auto' }}
                      data-annot-ignore="true"
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setIsResizing(true);
                        setResizeType('corner');
                        setResizeHandle('nw');
                        setSelectedAnnotId(a.id);
                        setDragStart({
                          x: e.nativeEvent.clientX,
                          y: e.nativeEvent.clientY,
                          annotRect: { ...a.rect }
                        });
                        console.log('🔄 左上角のリサイズ開始 (アスペクト比固定)');
                      }}
                    />
                    
                    {/* 右上角 */}
                    <rect
                      x={a.rect.x + a.rect.w - 4}
                      y={a.rect.y - 4}
                      width={8}
                      height={8}
                      fill="#3b82f6"
                      stroke="#fff"
                      strokeWidth={1}
                      style={{ cursor: "ne-resize", pointerEvents: 'auto' }}
                      data-annot-ignore="true"
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setIsResizing(true);
                        setResizeType('corner');
                        setResizeHandle('ne');
                        setSelectedAnnotId(a.id);
                        setDragStart({
                          x: e.nativeEvent.clientX,
                          y: e.nativeEvent.clientY,
                          annotRect: { ...a.rect }
                        });
                        console.log('🔄 右上角のリサイズ開始 (アスペクト比固定)');
                      }}
                    />
                    
                    {/* 左下角 */}
                    <rect
                      x={a.rect.x - 4}
                      y={a.rect.y + a.rect.h - 4}
                      width={8}
                      height={8}
                      fill="#3b82f6"
                      stroke="#fff"
                      strokeWidth={1}
                      style={{ cursor: "sw-resize", pointerEvents: 'auto' }}
                      data-annot-ignore="true"
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setIsResizing(true);
                        setResizeType('corner');
                        setResizeHandle('sw');
                        setSelectedAnnotId(a.id);
                        setDragStart({
                          x: e.nativeEvent.clientX,
                          y: e.nativeEvent.clientY,
                          annotRect: { ...a.rect }
                        });
                        console.log('🔄 左下角のリサイズ開始 (アスペクト比固定)');
                      }}
                    />
                    
                    {/* 右下角 */}
                    <rect
                      x={a.rect.x + a.rect.w - 4}
                      y={a.rect.y + a.rect.h - 4}
                      width={8}
                      height={8}
                      fill="#3b82f6"
                      stroke="#fff"
                      strokeWidth={1}
                      style={{ cursor: "se-resize", pointerEvents: 'auto' }}
                      data-annot-ignore="true"
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setIsResizing(true);
                        setResizeType('corner');
                        setResizeHandle('se');
                        setSelectedAnnotId(a.id);
                        setDragStart({
                          x: e.nativeEvent.clientX,
                          y: e.nativeEvent.clientY,
                          annotRect: { ...a.rect }
                        });
                        console.log('🔄 右下角のリサイズ開始 (アスペクト比固定)');
                      }}
                    />
                    
                    {/* 4つの辺のリサイズハンドル - 一方向のみ */}
                    
                    {/* 上辺中央 */}
                    <rect
                      x={a.rect.x + a.rect.w / 2 - 4}
                      y={a.rect.y - 2}
                      width={8}
                      height={4}
                      fill="#3b82f6"
                      stroke="#fff"
                      strokeWidth={1}
                      style={{ cursor: "n-resize", pointerEvents: 'auto' }}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setIsResizing(true);
                        setResizeType('vertical');
                        setResizeHandle('n');
                        setSelectedAnnotId(a.id);
                        setDragStart({
                          x: e.nativeEvent.clientX,
                          y: e.nativeEvent.clientY,
                          annotRect: { ...a.rect }
                        });
                        console.log('🔄 上辺のリサイズ開始 (縦方向のみ)');
                      }}
                    />
                    
                    {/* 右辺中央 */}
                    <rect
                      x={a.rect.x + a.rect.w - 2}
                      y={a.rect.y + a.rect.h / 2 - 4}
                      width={4}
                      height={8}
                      fill="#3b82f6"
                      stroke="#fff"
                      strokeWidth={1}
                      style={{ cursor: "e-resize", pointerEvents: 'auto' }}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setIsResizing(true);
                        setResizeType('horizontal');
                        setResizeHandle('e');
                        setSelectedAnnotId(a.id);
                        setDragStart({
                          x: e.nativeEvent.clientX,
                          y: e.nativeEvent.clientY,
                          annotRect: { ...a.rect }
                        });
                        console.log('🔄 右辺のリサイズ開始 (横方向のみ)');
                      }}
                    />
                    
                    {/* 下辺中央 */}
                    <rect
                      x={a.rect.x + a.rect.w / 2 - 4}
                      y={a.rect.y + a.rect.h - 2}
                      width={8}
                      height={4}
                      fill="#3b82f6"
                      stroke="#fff"
                      strokeWidth={1}
                      style={{ cursor: "s-resize", pointerEvents: 'auto' }}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setIsResizing(true);
                        setResizeType('vertical');
                        setResizeHandle('s');
                        setSelectedAnnotId(a.id);
                        setDragStart({
                          x: e.nativeEvent.clientX,
                          y: e.nativeEvent.clientY,
                          annotRect: { ...a.rect }
                        });
                        console.log('🔄 下辺のリサイズ開始 (縦方向のみ)');
                      }}
                    />
                    
                    {/* 左辺中央 */}
                    <rect
                      x={a.rect.x - 2}
                      y={a.rect.y + a.rect.h / 2 - 4}
                      width={4}
                      height={8}
                      fill="#3b82f6"
                      stroke="#fff"
                      strokeWidth={1}
                      style={{ cursor: "w-resize", pointerEvents: 'auto' }}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        setIsResizing(true);
                        setResizeType('horizontal');
                        setResizeHandle('w');
                        setSelectedAnnotId(a.id);
                        setDragStart({
                          x: e.nativeEvent.clientX,
                          y: e.nativeEvent.clientY,
                          annotRect: { ...a.rect }
                        });
                        console.log('🔄 左辺のリサイズ開始 (横方向のみ)');
                      }}
                    />
                  </>
                )}
                
                {/* バッジ接続線（視認性のため白下地＋色線） */}
                {(() => {
                  const dx = cx - anchor.x;
                  const dy = cy - anchor.y;
                  const len = Math.hypot(dx, dy) || 1;
                  const endX = cx - (dx / len) * (r - 0.5);
                  const endY = cy - (dy / len) * (r - 0.5);
                  return (
                    <>
                      <line
                        x1={anchor.x}
                        y1={anchor.y}
                        x2={endX}
                        y2={endY}
                        stroke="#ffffff"
                        strokeWidth={4}
                        style={{ pointerEvents: 'none' }}
                        data-annot-ignore="true"
                      />
                      <line
                        x1={anchor.x}
                        y1={anchor.y}
                        x2={endX}
                        y2={endY}
                        stroke={strokeColor}
                        strokeWidth={2}
                        style={{ pointerEvents: 'none' }}
                        data-annot-ignore="true"
                      />
                    </>
                  );
                })()}
                
                {/* 注釈番号 */}
                <circle 
                  cx={cx} 
                  cy={cy} 
                  r={r} 
                  fill={isSelected ? "#3b82f6" : isHovered ? "#f59e0b" : "#dc2626"}
                  style={{ pointerEvents: 'none' }}
                  data-annot-ignore="true"
                  onMouseEnter={() => {
                    console.log(`🔴 注釈${n}の番号にマウスが入りました (id: ${a.id})`);
                    setHoveredAnnotId(a.id);
                  }}
                  onMouseLeave={() => {
                    console.log(`🔴 注釈${n}の番号からマウスが出ました`);
                    setHoveredAnnotId(null);
                  }}
                />
                <text 
                  x={cx} 
                  y={cy} 
                  fill="#fff" 
                  fontSize={12} 
                  fontWeight={700} 
                  dominantBaseline="middle" 
                  textAnchor="middle"
                  onMouseEnter={() => setHoveredAnnotId(a.id)}
                  onMouseLeave={() => setHoveredAnnotId(null)}
                  style={{ cursor: "pointer", pointerEvents: 'none' }}
                  data-annot-ignore="true"
                >
                  {n}
                </text>
              </g>
              );
            });
          })()}
        </svg>
      )}
    </div>
  </div>
)}
</div>
</div>
</div>

{/* 右パネル - プロパティ・注釈リスト */}
<div style={{
  width: "320px",
  backgroundColor: "#ffffff",
  borderLeft: "1px solid #e2e8f0",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden"
}}>
  {/* 右パネルヘッダー */}
  <div style={{
    padding: "1rem",
    borderBottom: "1px solid #e2e8f0",
    backgroundColor: "#ffffff"
  }}>
    <h2 style={{ 
      margin: 0, 
      fontSize: "1rem", 
      fontWeight: "600", 
      color: "#1e293b" 
    }}>
      📝 注釈リスト
    </h2>
    <p style={{ 
      margin: "0.25rem 0 0 0", 
      fontSize: "0.75rem", 
      color: "#64748b" 
    }}>
      {annots.length}個の注釈
    </p>
  </div>
  
  {/* 注釈リスト */}
  <div style={{ 
    flex: 1, 
    padding: "1rem",
    overflow: "auto"
  }}>
    {annots.length === 0 ? (
      <div style={{
        textAlign: "center",
        color: "#9ca3af",
        fontSize: "0.875rem",
        padding: "2rem 0"
      }}>
        SVG要素をクリックして<br />注釈を追加してください
      </div>
    ) : (
      <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
        {[...annots].sort((a, b) => a.order - b.order).map((a) => (
          <div key={a.id} style={{
            display: "flex",
            alignItems: "flex-start",
            padding: "0.75rem",
            backgroundColor: selectedAnnotId === a.id ? "#eff6ff" : "#f8fafc",
            borderRadius: "8px",
            fontSize: "0.75rem",
            color: "#64748b",
            border: selectedAnnotId === a.id ? "1px solid #3b82f6" : "1px solid transparent",
            cursor: "pointer"
          }}
          onClick={() => setSelectedAnnotId(a.id)}
          >
            <div style={{
              width: "1.75rem",
              height: "1.75rem",
              borderRadius: "50%",
              backgroundColor: "#dc2626",
              color: "white",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "0.75rem",
              fontWeight: "bold",
              marginRight: "0.75rem",
              flexShrink: 0
            }}>
              {a.order}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ 
                fontWeight: "600", 
                color: "#374151",
                marginBottom: "0.25rem"
              }}>
                {a.targetSelector}
              </div>
              <div style={{ fontSize: "0.6875rem", color: "#9ca3af" }}>
                位置: ({a.rect.x.toFixed(0)}, {a.rect.y.toFixed(0)})<br />
                サイズ: {a.rect.w.toFixed(0)} × {a.rect.h.toFixed(0)}
              </div>
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
  
  {/* デバッグ情報 */}
  <div style={{
    padding: "1rem",
    borderTop: "1px solid #e2e8f0",
    backgroundColor: "#f8fafc"
  }}>
    <details>
      <summary style={{ 
        fontSize: "0.75rem", 
        color: "#64748b",
        cursor: "pointer",
        userSelect: "none"
      }}>
        🔧 デバッグ情報
      </summary>
      <div style={{ 
        marginTop: "0.5rem", 
        fontSize: "0.6875rem", 
        color: "#9ca3af",
        lineHeight: "1.4"
      }}>
        <div><strong>SVG サイズ:</strong> {imgSize ? `${imgSize.width} × ${imgSize.height}` : "未読み込み"}</div>
        <div><strong>注釈数:</strong> {annots.length}</div>
        <div><strong>対象要素:</strong> {TARGET_SELECTOR}</div>
      </div>
    </details>
  </div>
</div>
</div>
  );
}
