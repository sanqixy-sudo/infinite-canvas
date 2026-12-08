// Adapted from Reveric lib/shared/entity_graph/layout.dart.
// Copyright (c) 2026 looplj and contributors. AGPL-3.0 + NOTICES.
// Changes: deterministic radial seeds, bounded SVG view and plain numeric vectors.
export type GraphPoint = { x: number; y: number };
export type GraphEdge = { fromId: string; toId: string };

export function graphDepths(center: string, edges: GraphEdge[]) {
    const adjacency = new Map<string, Set<string>>();
    for (const edge of edges) {
        if (!adjacency.has(edge.fromId)) adjacency.set(edge.fromId, new Set());
        if (!adjacency.has(edge.toId)) adjacency.set(edge.toId, new Set());
        adjacency.get(edge.fromId)!.add(edge.toId); adjacency.get(edge.toId)!.add(edge.fromId);
    }
    const depths = new Map([[center, 0]]), queue = [center];
    for (let i = 0; i < queue.length; i++) for (const neighbor of adjacency.get(queue[i]) || []) if (!depths.has(neighbor)) { depths.set(neighbor, depths.get(queue[i])! + 1); queue.push(neighbor); }
    return depths;
}

export function computeStoryGraph(ids: string[], edges: GraphEdge[], center = "") {
    if (ids.length > 80) throw new Error("关系图一次显示最多 80 个实体，请缩小关联范围");
    const positions = new Map<string, GraphPoint>();
    if (!ids.length) return positions;
    if (ids.length === 1) return new Map([[ids[0], { x: 0, y: 0 }]]);
    const depths = graphDepths(center, edges), layers = new Map<number, string[]>();
    const last = Math.max(0, ...depths.values()) + 1;
    for (const id of ids) { const depth = depths.get(id) ?? last; if (!layers.has(depth)) layers.set(depth, []); layers.get(depth)!.push(id); }
    for (const [depth, keys] of layers) keys.sort().forEach((id, i) => { const angle = Math.PI * 2 * i / keys.length - Math.PI / 2, radius = depth ? 170 * depth : 0; positions.set(id, { x: radius ? Math.cos(angle) * radius : 0, y: radius ? Math.sin(angle) * radius : 0 }); });
    const pairs = [...new Map(edges.filter((edge) => edge.fromId !== edge.toId).map((edge) => [JSON.stringify([edge.fromId, edge.toId].sort()), edge])).values()];
    const iterations = Math.min(300, 80 + ids.length * 8), k = 170;
    let temperature = k * 2.5;
    const vector = (a: GraphPoint, b: GraphPoint, seed: number) => {
        const x = a.x - b.x, y = a.y - b.y, distance = Math.hypot(x, y);
        return distance >= .01 ? { x: x / distance, y: y / distance, distance } : { x: Math.cos(seed * 2.39996), y: Math.sin(seed * 2.39996), distance: .01 };
    };
    for (let iteration = 0; iteration < iterations; iteration++) {
        const disp = new Map(ids.map((id) => [id, { x: 0, y: 0 }]));
        for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) {
            const delta = vector(positions.get(ids[a])!, positions.get(ids[b])!, a + b), force = k * k / delta.distance + Math.max(0, 150 - delta.distance) ** 2 * .8;
            disp.get(ids[a])!.x += delta.x * force; disp.get(ids[a])!.y += delta.y * force;
            disp.get(ids[b])!.x -= delta.x * force; disp.get(ids[b])!.y -= delta.y * force;
        }
        for (const edge of pairs) {
            const from = positions.get(edge.fromId), to = positions.get(edge.toId); if (!from || !to) continue;
            const delta = vector(from, to, 1), force = delta.distance ** 2 / k;
            disp.get(edge.fromId)!.x -= delta.x * force; disp.get(edge.fromId)!.y -= delta.y * force;
            disp.get(edge.toId)!.x += delta.x * force; disp.get(edge.toId)!.y += delta.y * force;
        }
        for (const id of ids) { if (id === center) continue; const d = disp.get(id)!, length = Math.hypot(d.x, d.y); if (length) { const scale = Math.min(length, temperature) / length; positions.get(id)!.x += d.x * scale; positions.get(id)!.y += d.y * scale; } }
        temperature -= k * 2.5 / iterations;
    }
    for (let iteration = 0; iteration < 60; iteration++) {
        let moved = false;
        for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) {
            const first = positions.get(ids[a])!, second = positions.get(ids[b])!, delta = vector(first, second, a + b);
            if (delta.distance >= 150) continue;
            const push = (150 - delta.distance) / 2;
            if (ids[a] !== center) { first.x += delta.x * push; first.y += delta.y * push; }
            if (ids[b] !== center) { second.x -= delta.x * push; second.y -= delta.y * push; }
            moved = true;
        }
        if (!moved) break;
    }
    return positions;
}
