/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { useReactFlow, useStoreApi, type Node } from '@xyflow/react';
import type { NetworkActivity, NetworkEntityKind } from '../utils/orgNetworkGraph';

type NetworkNodeData = {
  label: string;
  kind: NetworkEntityKind;
  entityId: string;
  departmentColor: string;
  diameter: number;
  onExpand?: () => void;
};

export type OrgNetworkFlowNode = Node<NetworkNodeData, 'network'>;
export type OrgNetworkCanvasEdge = {
  id: string;
  source: string;
  target: string;
  color: string;
  opacity: number;
  dashed: boolean;
};

type OrgNetworkCanvasProps = {
  nodes: OrgNetworkFlowNode[];
  edges: OrgNetworkCanvasEdge[];
  activity?: NetworkActivity;
  activeNodeId?: string;
  label: string;
  onSelect: (node: OrgNetworkFlowNode) => void;
};

const themeColor = (styles: CSSStyleDeclaration, token: string) => styles.getPropertyValue(token.slice(4, -1)).trim();

function traceEdge(path: Path2D, start: OrgNetworkFlowNode['position'], end: OrgNetworkFlowNode['position']) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  path.moveTo(start.x, start.y);
  path.bezierCurveTo(
    start.x + dx * 0.3 - dy * 0.1,
    start.y + dy * 0.3 + dx * 0.1,
    end.x - dx * 0.3 - dy * 0.1,
    end.y - dy * 0.3 + dx * 0.1,
    end.x,
    end.y
  );
}

export const OrgNetworkCanvas = ({ nodes, edges, activity, activeNodeId, label, onSelect }: OrgNetworkCanvasProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activityRef = useRef<HTMLCanvasElement>(null);
  const announcementRef = useRef<HTMLSpanElement>(null);
  const keyboardNode = useRef<string | undefined>(undefined);
  const store = useStoreApi();
  const { setCenter } = useReactFlow();
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    const pane = canvas?.closest('.react-flow')?.querySelector<HTMLElement>('.react-flow__pane');
    if (!canvas || !context || !pane) return;

    const paths = new Map<string, { color: string; opacity: number; dashed: boolean; path: Path2D }>();
    for (const { source, target, color, opacity, dashed } of edges) {
      const start = byId.get(source)?.position;
      const end = byId.get(target)?.position;
      if (!start || !end) continue;
      const key = JSON.stringify([color, opacity, dashed]);
      const batch = paths.get(key) ?? { color, opacity, dashed, path: new Path2D() };
      traceEdge(batch.path, start, end);
      paths.set(key, batch);
    }
    const dots = new Map<string, OrgNetworkFlowNode[]>();
    for (const node of nodes) {
      const group = dots.get(node.data.departmentColor) ?? [];
      group.push(node);
      dots.set(node.data.departmentColor, group);
    }

    let hoveredId: string | undefined;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(width * scale)) canvas.width = Math.round(width * scale);
      if (canvas.height !== Math.round(height * scale)) canvas.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, height);
      const [x, y, zoom] = store.getState().transform;
      const styles = getComputedStyle(canvas);
      const color = (token: string) => themeColor(styles, token);
      context.save();
      context.translate(x, y);
      context.scale(zoom, zoom);
      context.lineWidth = Math.max(1.5, 0.55 / zoom);
      for (const batch of paths.values()) {
        context.strokeStyle = color(batch.color);
        context.globalAlpha = batch.opacity;
        context.setLineDash(batch.dashed ? [5 / zoom, 4 / zoom] : []);
        context.stroke(batch.path);
      }
      context.globalAlpha = 1;
      context.setLineDash([]);

      for (const [token, group] of dots) {
        context.fillStyle = color(token);
        context.beginPath();
        for (const { position, data } of group) {
          const radius = Math.max(1.7 / zoom, data.diameter / 2);
          context.moveTo(position.x + radius, position.y);
          context.arc(position.x, position.y, radius, 0, Math.PI * 2);
        }
        context.fill();
      }
      context.restore();

      // P2-13: Render compact node labels by default with collision avoidance so
      // Root CEO -> Department -> Team connections are immediately legible.
      const labelBg = color('var(--color-bg-2)');
      const labelBorder = color('var(--color-border-2)');
      const labelTextPrimary = color('var(--color-text-1)');
      const labelTextSecondary = color('var(--color-text-2)');
      const placedBoxes: Array<{ left: number; right: number; top: number; bottom: number }> = [];
      const priorityOrder: Record<NetworkEntityKind, number> = {
        ceo: 0,
        department: 1,
        project: 2,
        team: 3,
        member: 4,
      };
      const labelCandidates = nodes
        .filter((node) => {
          if (node.id === hoveredId) return false;
          if (node.data.kind === 'ceo' || node.data.kind === 'department') return true;
          if (node.data.kind === 'team' || node.data.kind === 'project') return zoom >= 0.35 || nodes.length <= 40;
          return zoom >= 0.85 || nodes.length <= 20;
        })
        .toSorted((a, b) => priorityOrder[a.data.kind] - priorityOrder[b.data.kind]);

      context.textAlign = 'center';
      context.textBaseline = 'middle';
      for (const node of labelCandidates) {
        const screenX = x + node.position.x * zoom;
        const screenY = y + node.position.y * zoom;
        if (screenX < 16 || screenX > width - 16 || screenY < 16 || screenY > height - 16) continue;
        const radius = Math.max(2, (node.data.diameter * zoom) / 2);
        const isPrimary = node.data.kind === 'ceo' || node.data.kind === 'department';
        context.font = isPrimary ? '600 11px system-ui' : '10px system-ui';
        const raw = node.data.label;
        const text = raw.length > 20 ? `${raw.slice(0, 19)}…` : raw;
        const pillW = Math.min(156, Math.max(40, context.measureText(text).width + 10));
        const pillH = isPrimary ? 17 : 15;
        const labelX = Math.min(width - pillW / 2 - 4, Math.max(pillW / 2 + 4, screenX));
        const labelY = screenY + radius + pillH / 2 + 5;
        const box = {
          left: labelX - pillW / 2 - 2,
          right: labelX + pillW / 2 + 2,
          top: labelY - pillH / 2 - 2,
          bottom: labelY + pillH / 2 + 2,
        };
        const overlaps = placedBoxes.some(
          (b) => !(box.right < b.left || box.left > b.right || box.bottom < b.top || box.top > b.bottom)
        );
        if (overlaps && node.data.kind !== 'ceo') continue;
        placedBoxes.push(box);

        context.save();
        context.globalAlpha = isPrimary ? 0.92 : 0.82;
        context.fillStyle = labelBg;
        context.strokeStyle = labelBorder;
        context.lineWidth = 1;
        context.beginPath();
        if (typeof context.roundRect === 'function') {
          context.roundRect(labelX - pillW / 2, labelY - pillH / 2, pillW, pillH, 6);
        } else {
          context.rect(labelX - pillW / 2, labelY - pillH / 2, pillW, pillH);
        }
        context.fill();
        context.stroke();
        context.fillStyle = isPrimary ? labelTextPrimary : labelTextSecondary;
        context.fillText(text, labelX, labelY, pillW - 8);
        context.restore();
      }

      const active =
        hoveredId ?? (document.activeElement === canvas ? keyboardNode.current : undefined) ?? activeNodeId;
      const activeNode = active ? byId.get(active) : undefined;
      if (activeNode) {
        const { id, position, data } = activeNode;
        const screenX = x + position.x * zoom;
        const screenY = y + position.y * zoom;
        if (screenX < 0 || screenX > width || screenY < 0 || screenY > height) return;
        const radius = Math.max(1.7, (data.diameter * zoom) / 2);
        context.strokeStyle = color(data.departmentColor);
        context.lineWidth = 1.25;
        context.beginPath();
        context.arc(screenX, screenY, radius + 3, 0, Math.PI * 2);
        context.stroke();
        if (id !== hoveredId) return;

        context.font = data.kind === 'ceo' ? '600 13px system-ui' : '12px system-ui';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        const textWidth = Math.min(width - 10, 300, context.measureText(data.label).width + 12);
        const labelX = Math.min(width - textWidth / 2, Math.max(textWidth / 2, screenX));
        const above = screenY - radius - 23;
        const labelY = above >= 10 ? above : screenY + radius + 34;
        context.fillStyle = color('var(--color-bg-2)');
        context.fillRect(labelX - textWidth / 2, labelY - 9, textWidth, 18);
        context.fillStyle = color('var(--color-text-1)');
        context.fillText(data.label, labelX, labelY, textWidth - 8);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };

    const hitTest = (event: MouseEvent) => {
      const bounds = canvas.getBoundingClientRect();
      const [x, y, zoom] = store.getState().transform;
      const worldX = (event.clientX - bounds.left - x) / zoom;
      const worldY = (event.clientY - bounds.top - y) / zoom;
      let hit: OrgNetworkFlowNode | undefined;
      let closest = Infinity;
      for (const node of nodes) {
        const radius = Math.max(9 / zoom, node.data.diameter / 2);
        const distance = (worldX - node.position.x) ** 2 + (worldY - node.position.y) ** 2;
        if (distance <= radius ** 2 && distance < closest) {
          hit = node;
          closest = distance;
        }
      }
      return hit;
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.buttons) return;
      const id = hitTest(event)?.id;
      if (id === hoveredId) return;
      hoveredId = id;
      pane.style.cursor = id ? 'pointer' : '';
      schedule();
    };
    const onPointerLeave = () => {
      hoveredId = undefined;
      pane.style.cursor = '';
      schedule();
    };
    const onClick = (event: MouseEvent) => {
      const hit = hitTest(event);
      if (hit) onSelect(hit);
    };
    const onDoubleClick = (event: MouseEvent) => hitTest(event)?.data.onExpand?.();
    const onKeyDown = (event: KeyboardEvent) => {
      const index = nodes.findIndex(({ id }) => id === keyboardNode.current);
      if (event.key === 'Enter' || event.key === ' ') {
        const hit = nodes[index < 0 ? 0 : index];
        if (hit) {
          event.preventDefault();
          onSelect(hit);
        }
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || !nodes.length) return;
      event.preventDefault();
      hoveredId = undefined;
      const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
      const next = nodes[index < 0 ? 0 : (index + (forward ? 1 : -1) + nodes.length) % nodes.length];
      keyboardNode.current = next.id;
      if (announcementRef.current) announcementRef.current.textContent = next.ariaLabel ?? next.data.label;
      const [x, y, zoom] = store.getState().transform;
      const screenX = x + next.position.x * zoom;
      const screenY = y + next.position.y * zoom;
      if (screenX < 20 || screenX > canvas.clientWidth - 20 || screenY < 20 || screenY > canvas.clientHeight - 20) {
        void setCenter(next.position.x, next.position.y, { zoom });
      }
      schedule();
    };

    const resize = new ResizeObserver(schedule);
    resize.observe(canvas);
    const theme = new MutationObserver(schedule);
    theme.observe(document.documentElement, { attributes: true });
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.transform === previous.transform) return;
      hoveredId = undefined;
      pane.style.cursor = '';
      schedule();
    });
    pane.addEventListener('pointermove', onPointerMove);
    pane.addEventListener('pointerleave', onPointerLeave);
    pane.addEventListener('click', onClick);
    pane.addEventListener('dblclick', onDoubleClick);
    canvas.addEventListener('keydown', onKeyDown);
    canvas.addEventListener('focus', schedule);
    canvas.addEventListener('blur', schedule);
    schedule();

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      theme.disconnect();
      unsubscribe();
      pane.removeEventListener('pointermove', onPointerMove);
      pane.removeEventListener('pointerleave', onPointerLeave);
      pane.removeEventListener('click', onClick);
      pane.removeEventListener('dblclick', onDoubleClick);
      pane.style.cursor = '';
      canvas.removeEventListener('keydown', onKeyDown);
      canvas.removeEventListener('focus', schedule);
      canvas.removeEventListener('blur', schedule);
    };
  }, [activeNodeId, byId, edges, nodes, onSelect, setCenter, store]);

  useEffect(() => {
    const canvas = activityRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !activity) return;
    const marked = nodes.flatMap((node) => {
      const mark = activity.marks.get(node.id);
      return mark ? [{ node, mark }] : [];
    });
    const running = marked.filter(({ mark }) => mark === 'running').length;
    const route = new Path2D();
    for (const { id, source, target } of edges) {
      if (!activity.edges.has(id)) continue;
      const start = byId.get(source)?.position;
      const end = byId.get(target)?.position;
      if (start && end) traceEdge(route, start, end);
    }

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let drawnTransform = store.getState().transform;
    const draw = () => {
      frame = 0;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(width * scale)) canvas.width = Math.round(width * scale);
      if (canvas.height !== Math.round(height * scale)) canvas.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, width, height);
      drawnTransform = store.getState().transform;
      const [x, y, zoom] = drawnTransform;
      canvas.style.transform = '';
      const styles = getComputedStyle(canvas);
      const working = themeColor(styles, 'var(--org-team)');
      const pulse = !motion.matches && running > 0 && running <= 15 && !document.hidden;
      const wave = pulse ? (1 + Math.sin(performance.now() / 230)) / 2 : 0.5;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(zoom, zoom);
      ctx.strokeStyle = working;
      ctx.lineWidth = 1.5 / zoom;
      ctx.globalAlpha = 0.58;
      ctx.stroke(route);
      ctx.restore();
      for (const { node, mark } of marked) {
        const centerX = x + node.position.x * zoom;
        const centerY = y + node.position.y * zoom;
        const radius = Math.max(1.7, (node.data.diameter * zoom) / 2) + 3;
        const color =
          mark === 'blocked'
            ? themeColor(styles, 'var(--danger)')
            : mark === 'queued'
              ? themeColor(styles, 'var(--warning)')
              : working;
        ctx.strokeStyle = color;
        ctx.globalAlpha = mark === 'branch' ? 0.72 : 0.95;
        ctx.setLineDash(mark === 'queued' ? [2, 3] : []);
        ctx.lineWidth = mark === 'running' ? 2 : 1.25;
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
        ctx.stroke();
        if (mark === 'blocked') {
          ctx.beginPath();
          ctx.moveTo(centerX - 2, centerY - 2);
          ctx.lineTo(centerX + 2, centerY + 2);
          ctx.moveTo(centerX + 2, centerY - 2);
          ctx.lineTo(centerX - 2, centerY + 2);
          ctx.stroke();
        }
        if (mark === 'running') {
          ctx.globalAlpha = 0.35 - wave * 0.23;
          ctx.beginPath();
          ctx.arc(centerX, centerY, radius + 3 + wave * 6, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      if (pulse) timer = setTimeout(schedule, 45);
    };
    const schedule = () => {
      clearTimeout(timer);
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(canvas);
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.transform === previous.transform) return;
      // Reuse the last painted overlay while the camera moves. Repaint it at
      // native resolution once the viewport settles.
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      frame = 0;
      const [x, y, zoom] = state.transform;
      const [drawnX, drawnY, drawnZoom] = drawnTransform;
      const ratio = zoom / drawnZoom;
      canvas.style.transform = `translate(${x - drawnX * ratio}px, ${y - drawnY * ratio}px) scale(${ratio})`;
      timer = setTimeout(schedule, 90);
    });
    motion.addEventListener('change', schedule);
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      canvas.style.transform = '';
      resize.disconnect();
      unsubscribe();
      motion.removeEventListener('change', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [activity, byId, edges, nodes, store]);

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-label={label}
        data-network-node-count={nodes.length}
        className='pointer-events-none absolute inset-0 z-1 size-full'
        tabIndex={0}
      />
      {Boolean(activity?.marks.size) && (
        <canvas
          ref={activityRef}
          aria-hidden='true'
          data-network-activity
          data-running-count={nodes.filter(({ id }) => activity?.marks.get(id) === 'running').length}
          data-queued-count={nodes.filter(({ id }) => activity?.marks.get(id) === 'queued').length}
          style={{ transformOrigin: '0 0', willChange: 'transform' }}
          className='pointer-events-none absolute inset-0 z-2 size-full'
        />
      )}
      <span ref={announcementRef} aria-live='polite' className='sr-only' />
    </>
  );
};
