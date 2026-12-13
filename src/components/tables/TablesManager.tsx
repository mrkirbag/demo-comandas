import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, LayoutGrid, Loader2, Move, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Alert, EmptyState, SkeletonGrid } from '@/components/ui/Feedback';
import Modal from '@/components/ui/Modal';
import { parseError } from '@/lib/api/parseError';
import type { TableStatus } from '@/lib/db/types';
import type { TableWithActiveOrder } from '@/lib/db/tables';
import { useTables } from '@/lib/hooks/queries/useTables';
import { queryKeys } from '@/lib/query/keys';
import { withAppProviders } from '@/lib/providers/withAppProviders';
import { panelNavigate } from '@/lib/navigation/panelNavigate';

import './TablesManager.css';

type FormMode = 'create' | 'edit';

type TableFormState = {
  number: string;
  capacity: string;
};

type TablesManagerProps = {
  isAdmin?: boolean;
  variant?: 'full' | 'dashboard';
};

type Point = { x: number; y: number };
type PositionsMap = Record<string, Point>;

const TABLE_W = 124;
const TABLE_H = 112;
const GRID_SIZE = 16;
const GRID_GAP = 16;
const VIEW_PAD = 12;
const EDIT_MIN_HEIGHT = 440;
const EDIT_MIN_WIDTH = 720;

const STATUS_LABELS: Record<TableStatus, string> = {
  libre: 'Libre',
  ocupada: 'Ocupada',
  limpieza: 'Por limpiar',
};

const STATUS_HINTS: Record<TableStatus, string> = {
  libre: 'Toca para abrir comanda',
  ocupada: 'Clientes en mesa · Ver comanda',
  limpieza: 'Toca aquí para limpiar',
};

const emptyForm: TableFormState = {
  number: '',
  capacity: '4',
};

function snapToGrid(value: number): number {
  return Math.max(0, Math.round(value / GRID_SIZE) * GRID_SIZE);
}

function buildAutoGridPositions(tables: TableWithActiveOrder[], columns: number): PositionsMap {
  const cols = Math.max(1, columns);
  const map: PositionsMap = {};
  tables.forEach((table, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    map[table.id] = {
      x: snapToGrid(GRID_GAP + col * (TABLE_W + GRID_GAP)),
      y: snapToGrid(GRID_GAP + row * (TABLE_H + GRID_GAP)),
    };
  });
  return map;
}

function resolveTablePositions(tables: TableWithActiveOrder[]): PositionsMap {
  const map: PositionsMap = {};
  let maxPositionedBottom = GRID_GAP;
  const unpositioned: TableWithActiveOrder[] = [];

  for (const table of tables) {
    if (table.pos_x !== null && table.pos_y !== null) {
      map[table.id] = { x: table.pos_x, y: table.pos_y };
      maxPositionedBottom = Math.max(maxPositionedBottom, table.pos_y + TABLE_H + GRID_GAP);
    } else {
      unpositioned.push(table);
    }
  }

  if (unpositioned.length > 0) {
    const cols = 4;
    const baseY = Object.keys(map).length > 0 ? maxPositionedBottom : GRID_GAP;
    unpositioned.forEach((table, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      map[table.id] = {
        x: snapToGrid(GRID_GAP + col * (TABLE_W + GRID_GAP)),
        y: snapToGrid(baseY + row * (TABLE_H + GRID_GAP)),
      };
    });
  }

  return map;
}

function TablesManager({ isAdmin = false, variant = 'full' }: TablesManagerProps) {
  const queryClient = useQueryClient();
  const showAdminTools = isAdmin && variant === 'full';
  const { tables, isPending, error } = useTables();
  const [actingId, setActingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [formMode, setFormMode] = useState<FormMode | null>(null);
  const [editingTable, setEditingTable] = useState<TableWithActiveOrder | null>(null);
  const [form, setForm] = useState<TableFormState>(emptyForm);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [isEditingLayout, setIsEditingLayout] = useState(false);
  const [draftPositions, setDraftPositions] = useState<PositionsMap>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    tableId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    maxX: number;
  } | null>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const updateWidth = () => {
      setContainerWidth(el.clientWidth);
    };
    updateWidth();

    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [tables.length, isEditingLayout]);

  const statusCounts = useMemo(() => {
    return tables.reduce(
      (acc, table) => {
        acc[table.status] += 1;
        return acc;
      },
      { libre: 0, ocupada: 0, limpieza: 0 } as Record<TableStatus, number>,
    );
  }, [tables]);

  const resolvedPositions = useMemo(() => resolveTablePositions(tables), [tables]);
  const activePositions = isEditingLayout ? draftPositions : resolvedPositions;

  const viewMetrics = useMemo(() => {
    if (tables.length === 0) {
      return {
        minX: 0,
        minY: 0,
        contentWidth: 0,
        contentHeight: 0,
        scale: 1,
        scaledWidth: 0,
        scaledHeight: 0,
      };
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const table of tables) {
      const pos = activePositions[table.id] ?? { x: 0, y: 0 };
      minX = Math.min(minX, pos.x);
      minY = Math.min(minY, pos.y);
      maxX = Math.max(maxX, pos.x + TABLE_W);
      maxY = Math.max(maxY, pos.y + TABLE_H);
    }

    const contentWidth = Math.max(TABLE_W + VIEW_PAD * 2, maxX - minX + VIEW_PAD * 2);
    const contentHeight = Math.max(TABLE_H + VIEW_PAD * 2, maxY - minY + VIEW_PAD * 2);

    const scale =
      containerWidth > 0 && contentWidth > containerWidth
        ? Math.max(0.65, containerWidth / contentWidth)
        : 1;

    return {
      minX,
      minY,
      contentWidth,
      contentHeight,
      scale,
      scaledWidth: Math.ceil(contentWidth * scale),
      scaledHeight: Math.ceil(contentHeight * scale),
    };
  }, [tables, activePositions, containerWidth]);

  const editCanvasSize = useMemo(() => {
    let maxRight = EDIT_MIN_WIDTH;
    let maxBottom = EDIT_MIN_HEIGHT;

    for (const table of tables) {
      const pos = draftPositions[table.id];
      if (!pos) continue;
      maxRight = Math.max(maxRight, pos.x + TABLE_W + GRID_GAP * 2);
      maxBottom = Math.max(maxBottom, pos.y + TABLE_H + GRID_GAP * 2);
    }

    return {
      width: Math.max(containerWidth || EDIT_MIN_WIDTH, maxRight),
      height: maxBottom,
    };
  }, [tables, draftPositions, containerWidth]);

  const saveMutation = useMutation({
    mutationFn: async ({
      mode,
      tableId,
      payload,
    }: {
      mode: FormMode;
      tableId?: string;
      payload: { number: string; capacity: number };
    }) => {
      const url = mode === 'edit' && tableId ? `/api/tables/${tableId}` : '/api/tables';
      const method = mode === 'edit' ? 'PATCH' : 'POST';
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await parseError(response));
    },
    onSuccess: () => {
      closeForm();
      void queryClient.invalidateQueries({ queryKey: queryKeys.tables });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'No se pudo guardar la mesa');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/tables/${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(await parseError(response));
    },
    onSuccess: () => {
      closeForm();
      void queryClient.invalidateQueries({ queryKey: queryKeys.tables });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'No se pudo eliminar la mesa');
    },
  });

  const saveLayoutMutation = useMutation({
    mutationFn: async (positionsMap: PositionsMap) => {
      const positions = tables.map((table) => {
        const pos = positionsMap[table.id] ?? resolvedPositions[table.id] ?? { x: 0, y: 0 };
        return {
          id: table.id,
          pos_x: Math.max(0, Math.round(pos.x)),
          pos_y: Math.max(0, Math.round(pos.y)),
        };
      });

      const response = await fetch('/api/tables/layout', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positions }),
      });
      if (!response.ok) throw new Error(await parseError(response));
      return response.json() as Promise<{ tables: TableWithActiveOrder[] }>;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.tables, data.tables);
      setIsEditingLayout(false);
      setActionError('');
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'No se pudo guardar el croquis');
    },
  });

  const openOrderMutation = useMutation({
    mutationFn: async (tableId: string) => {
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ table_id: tableId }),
      });
      if (!response.ok) throw new Error(await parseError(response));
      return response.json() as Promise<{ order: { id: string } }>;
    },
    onMutate: (tableId) => {
      setActingId(tableId);
      setActionError('');
    },
    onSuccess: (data) => {
      void panelNavigate(`/panel/comandas/${data.order.id}`);
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'No se pudo abrir la comanda');
    },
    onSettled: () => setActingId(null),
  });

  const markFreeMutation = useMutation({
    mutationFn: async (tableId: string) => {
      const response = await fetch(`/api/tables/${tableId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'libre' }),
      });
      if (!response.ok) throw new Error(await parseError(response));
    },
    onMutate: (tableId) => {
      setActingId(tableId);
      setActionError('');
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tables });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'No se pudo actualizar la mesa');
    },
    onSettled: () => setActingId(null),
  });

  function openCreateForm() {
    setFormMode('create');
    setEditingTable(null);
    setForm(emptyForm);
    setActionError('');
  }

  function openEditForm(table: TableWithActiveOrder, event: React.MouseEvent) {
    event.stopPropagation();
    setFormMode('edit');
    setEditingTable(table);
    setForm({ number: table.number, capacity: String(table.capacity) });
    setActionError('');
  }

  function closeForm() {
    setFormMode(null);
    setEditingTable(null);
    setForm(emptyForm);
    setConfirmDeleteId(null);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    saveMutation.mutate({
      mode: formMode ?? 'create',
      tableId: editingTable?.id,
      payload: { number: form.number.trim(), capacity: Number(form.capacity) },
    });
  }

  function handleTableClick(table: TableWithActiveOrder) {
    if (isEditingLayout || actingId) return;

    if (table.status === 'libre') {
      openOrderMutation.mutate(table.id);
      return;
    }

    if (table.status === 'ocupada') {
      if (table.active_order_id) {
        void panelNavigate(`/panel/comandas/${table.active_order_id}`);
      } else {
        setActionError(`La mesa ${table.number} está ocupada pero no tiene comanda activa`);
      }
      return;
    }

    if (table.status === 'limpieza') {
      markFreeMutation.mutate(table.id);
    }
  }

  function handleDeleteClick(table: TableWithActiveOrder, event: React.MouseEvent) {
    event.stopPropagation();
    setConfirmDeleteId(table.id);
    setEditingTable(table);
  }

  function startEditingLayout() {
    setDraftPositions(resolveTablePositions(tables));
    setIsEditingLayout(true);
    setActionError('');
  }

  function cancelEditingLayout() {
    setIsEditingLayout(false);
    setDraggingId(null);
    dragRef.current = null;
  }

  function handleAutoArrange() {
    const usableW = Math.max(containerWidth || EDIT_MIN_WIDTH, 320);
    const cols = Math.max(2, Math.floor((usableW - GRID_GAP) / (TABLE_W + GRID_GAP)));
    setDraftPositions(buildAutoGridPositions(tables, cols));
  }

  function handlePointerDown(tableId: string, event: React.PointerEvent<HTMLDivElement>) {
    if (!isEditingLayout || event.button !== 0) return;
    if ((event.target as HTMLElement).closest('.tables-manager__card-actions')) return;

    const currentPos = draftPositions[tableId] ?? resolvedPositions[tableId] ?? { x: 0, y: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingId(tableId);
    dragRef.current = {
      tableId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      origX: currentPos.x,
      origY: currentPos.y,
      maxX: Math.max(0, editCanvasSize.width - TABLE_W),
    };
  }

  function handlePointerMove(tableId: string, event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!isEditingLayout || !drag || drag.tableId !== tableId) return;

    const dx = event.clientX - drag.startClientX;
    const dy = event.clientY - drag.startClientY;

    const nextX = Math.min(drag.maxX, snapToGrid(drag.origX + dx));
    const nextY = Math.min(1200, snapToGrid(drag.origY + dy));

    setDraftPositions((prev) => {
      const existing = prev[tableId];
      if (existing && existing.x === nextX && existing.y === nextY) return prev;
      return { ...prev, [tableId]: { x: nextX, y: nextY } };
    });
  }

  function handlePointerUp(tableId: string, event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.tableId !== tableId) return;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setDraggingId(null);
  }

  const displayError =
    actionError ||
    (error instanceof Error ? error.message : error ? 'No se pudieron cargar las mesas' : '');

  const saving = saveMutation.isPending || deleteMutation.isPending;

  return (
    <div className="tables-manager">
      <div className="tables-manager__toolbar">
        <div className="tables-manager__legend" aria-label="Estados de mesa">
          {(Object.keys(STATUS_LABELS) as TableStatus[]).map((status) => (
            <span key={status} className="tables-manager__legend-item">
              <span className={`tables-manager__legend-dot tables-manager__legend-dot--${status}`} />
              {STATUS_LABELS[status]} ({statusCounts[status]})
            </span>
          ))}
        </div>

        <div className="tables-manager__toolbar-actions">
          <div className="tables-manager__summary">
            <span className="tables-manager__summary-value">{tables.length}</span>
            <div className="tables-manager__summary-copy">
              <span className="tables-manager__summary-label">Mesas</span>
              <span className="tables-manager__summary-total">en el local</span>
            </div>
          </div>

          {isAdmin && tables.length > 0 && !isEditingLayout && (
            <button
              type="button"
              className="tables-manager__btn tables-manager__btn--ghost"
              onClick={startEditingLayout}
            >
              <Move size={16} />
              Editar croquis
            </button>
          )}

          {isAdmin && isEditingLayout && (
            <>
              <button
                type="button"
                className="tables-manager__btn tables-manager__btn--ghost"
                onClick={handleAutoArrange}
                disabled={saveLayoutMutation.isPending}
              >
                <LayoutGrid size={16} />
                Auto-ordenar
              </button>
              <button
                type="button"
                className="tables-manager__btn tables-manager__btn--ghost"
                onClick={cancelEditingLayout}
                disabled={saveLayoutMutation.isPending}
              >
                <X size={16} />
                Cancelar
              </button>
              <button
                type="button"
                className="tables-manager__btn"
                onClick={() => saveLayoutMutation.mutate(draftPositions)}
                disabled={saveLayoutMutation.isPending}
              >
                {saveLayoutMutation.isPending ? (
                  <Loader2 className="tables-manager__spin" size={16} />
                ) : (
                  <Check size={16} />
                )}
                Guardar croquis
              </button>
            </>
          )}

          {showAdminTools && !isEditingLayout && (
            <button type="button" className="tables-manager__btn" onClick={openCreateForm}>
              <Plus size={16} />
              Nueva mesa
            </button>
          )}

          {variant === 'dashboard' && isAdmin && !isEditingLayout && (
            <a href="/panel/mesas" className="tables-manager__btn tables-manager__btn--ghost">
              Administrar mesas
            </a>
          )}
        </div>
      </div>

      {isEditingLayout && (
        <p className="tables-manager__edit-banner">
          Arrastra cada mesa para ubicarla según la distribución física del local y pulsa{' '}
          <strong>Guardar croquis</strong>.
        </p>
      )}

      {displayError && <Alert>{displayError}</Alert>}

      {isPending ? (
        <SkeletonGrid count={8} />
      ) : tables.length === 0 ? (
        <EmptyState
          title="No hay mesas configuradas."
          actions={
            showAdminTools ? (
              <button type="button" className="tables-manager__btn" onClick={openCreateForm}>
                <Plus size={16} />
                Crear primera mesa
              </button>
            ) : undefined
          }
        />
      ) : isEditingLayout ? (
        <div ref={viewportRef} className="tables-manager__croquis-viewport tables-manager__croquis-viewport--edit">
          <div
            className="tables-manager__croquis-canvas tables-manager__croquis-canvas--edit"
            style={{
              width: `${editCanvasSize.width}px`,
              height: `${editCanvasSize.height}px`,
            }}
          >
            {tables.map((table) => {
              const pos = draftPositions[table.id] ?? resolvedPositions[table.id] ?? { x: 0, y: 0 };
              const isDragging = draggingId === table.id;

              return (
                <div
                  key={table.id}
                  className={`tables-manager__card tables-manager__card--${table.status} tables-manager__card--editable${
                    isDragging ? ' tables-manager__card--dragging' : ''
                  }`}
                  style={{
                    width: `${TABLE_W}px`,
                    height: `${TABLE_H}px`,
                    transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
                  }}
                  onPointerDown={(event) => handlePointerDown(table.id, event)}
                  onPointerMove={(event) => handlePointerMove(table.id, event)}
                  onPointerUp={(event) => handlePointerUp(table.id, event)}
                  onPointerCancel={(event) => handlePointerUp(table.id, event)}
                  aria-label={`Mover mesa ${table.number}`}
                >
                  <span className="tables-manager__card-number">{table.number}</span>
                  <span className="tables-manager__card-label">
                    {table.status === 'limpieza' ? 'Ocupada' : STATUS_LABELS[table.status]}
                  </span>
                  <span className="tables-manager__card-capacity">
                    <Users size={12} style={{ display: 'inline', verticalAlign: '-2px' }} /> {table.capacity}{' '}
                    personas
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div ref={viewportRef} className="tables-manager__croquis-viewport">
          <div
            className="tables-manager__croquis-frame"
            style={{
              width: `${viewMetrics.scaledWidth}px`,
              height: `${viewMetrics.scaledHeight}px`,
            }}
          >
            <div
              className="tables-manager__croquis-canvas"
              style={{
                width: `${viewMetrics.contentWidth}px`,
                height: `${viewMetrics.contentHeight}px`,
                transform: viewMetrics.scale === 1 ? undefined : `scale(${viewMetrics.scale})`,
                transformOrigin: 'top left',
              }}
            >
              {tables.map((table) => {
                const isActing = actingId === table.id;
                const pos = activePositions[table.id] ?? { x: 0, y: 0 };
                const renderX = pos.x - viewMetrics.minX + VIEW_PAD;
                const renderY = pos.y - viewMetrics.minY + VIEW_PAD;

                return (
                  <div
                    key={table.id}
                    role="button"
                    tabIndex={0}
                    className={`tables-manager__card tables-manager__card--${table.status}`}
                    onClick={() => handleTableClick(table)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        handleTableClick(table);
                      }
                    }}
                    aria-disabled={isActing}
                    aria-label={
                      table.status === 'limpieza'
                        ? `Mesa ${table.number}, ocupada por limpiar. Toca para dejar disponible`
                        : `Mesa ${table.number}, ${STATUS_LABELS[table.status]}`
                    }
                    style={{
                      width: `${TABLE_W}px`,
                      height: `${TABLE_H}px`,
                      transform: `translate3d(${renderX}px, ${renderY}px, 0)`,
                      opacity: isActing ? 0.7 : undefined,
                      pointerEvents: isActing ? 'none' : undefined,
                    }}
                  >
                    {showAdminTools && (
                      <div className="tables-manager__card-actions">
                        <button
                          type="button"
                          className="tables-manager__icon-btn"
                          onClick={(event) => openEditForm(table, event)}
                          aria-label={`Editar mesa ${table.number}`}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="tables-manager__icon-btn"
                          onClick={(event) => handleDeleteClick(table, event)}
                          aria-label={`Eliminar mesa ${table.number}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}

                    <span className="tables-manager__card-number">{table.number}</span>
                    <span className="tables-manager__card-label">
                      {table.status === 'limpieza' ? 'Ocupada' : STATUS_LABELS[table.status]}
                    </span>
                    {table.status === 'limpieza' && (
                      <span className="tables-manager__card-sublabel">Por limpiar</span>
                    )}
                    <span className="tables-manager__card-capacity">
                      <Users size={11} style={{ display: 'inline', verticalAlign: '-2px' }} /> {table.capacity}{' '}
                      pers.
                    </span>
                    {isActing ? (
                      <span className="tables-manager__card-hint">Procesando…</span>
                    ) : (
                      <span
                        className={`tables-manager__card-hint${
                          table.status === 'limpieza' ? ' tables-manager__card-hint--action' : ''
                        }`}
                      >
                        {STATUS_HINTS[table.status]}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {showAdminTools && formMode && (
        <Modal
          open
          onClose={closeForm}
          title={formMode === 'create' ? 'Nueva mesa' : 'Editar mesa'}
          panelClassName="tables-manager__modal"
          className="tables-manager__modal-backdrop"
        >
          <form className="tables-manager__form" onSubmit={handleSubmit}>
            <div className="tables-manager__field">
              <label htmlFor="table-number">Número</label>
              <input
                id="table-number"
                type="text"
                value={form.number}
                onChange={(event) => setForm((prev) => ({ ...prev, number: event.target.value }))}
                required
                autoFocus
              />
            </div>

            <div className="tables-manager__field">
              <label htmlFor="table-capacity">Capacidad</label>
              <input
                id="table-capacity"
                type="number"
                min={1}
                max={50}
                value={form.capacity}
                onChange={(event) => setForm((prev) => ({ ...prev, capacity: event.target.value }))}
                required
              />
            </div>

            <div className="tables-manager__modal-actions">
              <button type="button" className="tables-manager__btn tables-manager__btn--ghost" onClick={closeForm}>
                Cancelar
              </button>
              <button type="submit" className="tables-manager__btn" disabled={saving}>
                {saving ? <Loader2 className="tables-manager__spin" size={16} /> : null}
                {formMode === 'create' ? 'Crear' : 'Guardar'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showAdminTools && confirmDeleteId && editingTable && (
        <Modal
          open
          onClose={closeForm}
          title={`Eliminar mesa ${editingTable.number}`}
          panelClassName="tables-manager__modal"
          className="tables-manager__modal-backdrop"
        >
          <p style={{ margin: '0 0 1.25rem', color: 'var(--color-text-muted)', fontSize: '0.875rem' }}>
            Esta acción no se puede deshacer. Solo se puede eliminar si no tiene comandas activas.
          </p>

          <div className="tables-manager__modal-actions">
            <button type="button" className="tables-manager__btn tables-manager__btn--ghost" onClick={closeForm}>
              Cancelar
            </button>
            <button
              type="button"
              className="tables-manager__btn tables-manager__btn--danger"
              disabled={saving}
              onClick={() => deleteMutation.mutate(confirmDeleteId)}
            >
              {saving ? <Loader2 className="tables-manager__spin" size={16} /> : null}
              Eliminar
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default withAppProviders(TablesManager);
