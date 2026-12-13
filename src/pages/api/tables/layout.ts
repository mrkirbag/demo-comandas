import type { APIRoute } from 'astro';

import { requireAdmin } from '@/lib/auth/require-admin';
import { type TablePositionUpdate, updateTablePositions } from '@/lib/db/tables';

type LayoutBody = {
  positions?: Array<{
    id?: unknown;
    pos_x?: unknown;
    pos_y?: unknown;
  }>;
};

export const PUT: APIRoute = async (context) => {
  const auth = requireAdmin(context);
  if (auth instanceof Response) return auth;

  let body: LayoutBody;

  try {
    body = await context.request.json();
  } catch {
    return Response.json({ error: 'Datos inválidos' }, { status: 400 });
  }

  if (!Array.isArray(body.positions) || body.positions.length === 0) {
    return Response.json({ error: 'Se requiere la lista de posiciones' }, { status: 400 });
  }

  const sanitized: TablePositionUpdate[] = [];

  for (const item of body.positions) {
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const posX = Number(item.pos_x);
    const posY = Number(item.pos_y);

    if (!id || !Number.isFinite(posX) || !Number.isFinite(posY) || posX < 0 || posY < 0) {
      return Response.json({ error: 'Posición de mesa inválida' }, { status: 400 });
    }

    sanitized.push({
      id,
      pos_x: Math.round(posX),
      pos_y: Math.round(posY),
    });
  }

  const tables = await updateTablePositions(sanitized);
  return Response.json({ tables });
};
