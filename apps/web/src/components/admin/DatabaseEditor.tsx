"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adminFetch } from "@/lib/auth/useViewer";
import { Button, inputClass, Notice, Select, TextInput } from "./ui";

/**
 * Direct Database Access (WEB APP DESIGN.md): a spreadsheet-style editor over every disc row.
 *
 * - A global search box plus a search box under every column; quick filters for Format and
 *   Movie/TV; click a column heading to sort.
 * - Tick rows to select them. Selected rows stay pinned at the top whatever the search shows,
 *   so you can search, tick, search again, tick more.
 * - Click a cell to edit it. On a selected row, the new value goes to every selected row (a
 *   bulk edit); "Only this row" changes just the one.
 * - Add a row (by title) and delete selected rows.
 *
 * Values are typed the way the Google Sheet shows them ("Yes"/"No", dd/mm/yyyy dates, comma
 * lists); every change is saved to the database and the Sheet.
 */

interface Column {
  field: string;
  label: string;
}
type Row = string[]; // [unique_id, ...one cell per column]

const PAGE = 100;
const MAX_DELETE = 200;

interface EditState {
  id: string;
  col: number;
  value: string;
}

export function DatabaseEditor() {
  const [columns, setColumns] = useState<Column[] | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [colFilters, setColFilters] = useState<Record<number, string>>({});
  const [formatFilter, setFormatFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pinned, setPinned] = useState<string[]>([]); // rows added this visit
  // How many search results to draw; starts again at PAGE whenever the search changes.
  const [paging, setPaging] = useState<{ key: string; limit: number }>({ key: "", limit: PAGE });
  const [edit, setEdit] = useState<EditState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "error" | "info" } | null>(null);
  const [newTitle, setNewTitle] = useState("");

  useEffect(() => {
    let cancelled = false;
    void adminFetch<{ columns: Column[]; rows: Row[] }>("/api/admin/titles").then((result) => {
      if (cancelled) return;
      if (!result.ok) return setLoadError(result.error);
      setColumns(result.data.columns);
      setRows(result.data.rows);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const colIndex = useCallback((field: string) => (columns ? columns.findIndex((c) => c.field === field) + 1 : -1), [columns]);
  const titleCol = colIndex("title");
  const formatCol = colIndex("format");
  const typeCol = colIndex("movie_or_tv");

  const distinct = useCallback(
    (col: number) => (col > 0 ? [...new Set(rows.map((r) => r[col]).filter(Boolean))].sort((a, b) => a.localeCompare(b)) : []),
    [rows]
  );
  const formats = useMemo(() => distinct(formatCol), [distinct, formatCol]);
  const types = useMemo(() => distinct(typeCol), [distinct, typeCol]);

  // Lower-cased row text, for the global search.
  const haystacks = useMemo(() => new Map(rows.map((r) => [r[0], r.slice(1).join("\u0001").toLowerCase()])), [rows]);

  const matches = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const filters = Object.entries(colFilters)
      .map(([col, text]) => [Number(col), text.trim().toLowerCase()] as const)
      .filter(([, text]) => text);
    let list = rows.filter((r) => {
      if (formatFilter && r[formatCol] !== formatFilter) return false;
      if (typeFilter && r[typeCol] !== typeFilter) return false;
      const hay = haystacks.get(r[0]) ?? "";
      if (!terms.every((t) => hay.includes(t))) return false;
      return filters.every(([col, text]) => (r[col] ?? "").toLowerCase().includes(text));
    });
    if (sort) {
      const { col, dir } = sort;
      list = [...list].sort((a, b) => dir * (a[col] ?? "").localeCompare(b[col] ?? "", undefined, { numeric: true, sensitivity: "base" }));
    }
    return list;
  }, [rows, query, colFilters, formatFilter, typeFilter, formatCol, typeCol, haystacks, sort]);

  const byId = useMemo(() => new Map(rows.map((r) => [r[0], r])), [rows]);
  const pinnedRows = useMemo(() => {
    const ids = [...pinned.filter((id) => !selected.has(id)), ...selected];
    return ids.map((id) => byId.get(id)).filter((r): r is Row => !!r);
  }, [pinned, selected, byId]);
  const pinnedIds = useMemo(() => new Set(pinnedRows.map((r) => r[0])), [pinnedRows]);
  const searchKey = JSON.stringify([query, colFilters, formatFilter, typeFilter, sort]);
  const limit = paging.key === searchKey ? paging.limit : PAGE;
  const visible = useMemo(() => matches.filter((r) => !pinnedIds.has(r[0])).slice(0, limit), [matches, pinnedIds, limit]);
  const hiddenCount = matches.filter((r) => !pinnedIds.has(r[0])).length - visible.length;


  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function applyCells(field: string, cells: Record<string, string>) {
    const col = colIndex(field);
    setRows((prev) => prev.map((r) => (r[0] in cells ? r.map((v, i) => (i === col ? cells[r[0]] : v)) : r)));
  }

  function sheetNote(sheet: { ok: boolean; error?: string } | undefined, done: string) {
    if (sheet && !sheet.ok) setMessage({ text: `${done} Note: ${sheet.error}`, tone: "error" });
    else setMessage({ text: done, tone: "ok" });
  }

  async function save(state: EditState, onlyThisRow: boolean) {
    if (!columns) return;
    const field = columns[state.col - 1].field;
    const ids = !onlyThisRow && selected.has(state.id) && selected.size > 1 ? [...selected] : [state.id];
    const current = byId.get(state.id)?.[state.col] ?? "";
    if (ids.length === 1 && current === state.value) return setEdit(null);
    if (ids.length > 1 && !window.confirm(`Set "${columns[state.col - 1].label}" to "${state.value || "(empty)"}" on all ${ids.length} selected rows?`)) return;

    setBusy(true);
    const result = await adminFetch<{ cells: Record<string, string>; sheet: { ok: boolean; error?: string } }>("/api/admin/titles", {
      method: "PATCH",
      body: { ids, field, value: state.value },
    });
    setBusy(false);
    if (!result.ok) return setMessage({ text: result.error, tone: "error" });
    applyCells(field, result.data.cells);
    setEdit(null);
    sheetNote(result.data.sheet, ids.length > 1 ? `Updated ${ids.length} rows.` : "Saved.");
  }

  async function addRow() {
    const title = newTitle.trim();
    if (!title) return;
    setBusy(true);
    const result = await adminFetch<{ row: Row; sheet: { ok: boolean; error?: string } }>("/api/admin/titles", { method: "POST", body: { title } });
    setBusy(false);
    if (!result.ok) return setMessage({ text: result.error, tone: "error" });
    setRows((prev) => [result.data.row, ...prev]);
    setPinned((prev) => [result.data.row[0], ...prev]);
    setNewTitle("");
    sheetNote(result.data.sheet, `Added "${title}". It's pinned at the top: click its cells to fill it in.`);
  }

  async function deleteSelected() {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (ids.length > MAX_DELETE) return setMessage({ text: `Delete at most ${MAX_DELETE} rows at a time.`, tone: "error" });
    const names = ids.slice(0, 6).map((id) => byId.get(id)?.[titleCol] ?? id);
    const more = ids.length > names.length ? `\n...and ${ids.length - names.length} more` : "";
    if (!window.confirm(`Delete ${ids.length} row(s) from the database AND the Google Sheet?\n\n${names.join("\n")}${more}\n\nThey're kept in the change log, but putting them back is a manual job.`)) return;
    setBusy(true);
    const result = await adminFetch<{ deleted: number; sheet: { ok: boolean; error?: string } }>("/api/admin/titles", { method: "DELETE", body: { ids } });
    setBusy(false);
    if (!result.ok) return setMessage({ text: result.error, tone: "error" });
    const gone = new Set(ids);
    setRows((prev) => prev.filter((r) => !gone.has(r[0])));
    setPinned((prev) => prev.filter((id) => !gone.has(id)));
    setSelected(new Set());
    sheetNote(result.data.sheet, `Deleted ${result.data.deleted} row(s).`);
  }

  if (loadError) return <Notice tone="error">{loadError}</Notice>;
  if (!columns) return <p className="text-mist">Loading the collection...</p>;

  const filtersActive = !!query || !!formatFilter || !!typeFilter || Object.values(colFilters).some((v) => v.trim());

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="panel clip-corner flex flex-col gap-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <TextInput
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search every column..."
            aria-label="Search every column"
            className="min-w-[16rem] flex-1"
          />
          <Select value={formatFilter} onChange={(e) => setFormatFilter(e.target.value)} aria-label="Format">
            <option value="">Any format</option>
            {formats.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </Select>
          <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Movie or TV">
            <option value="">Movie or TV: any</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
          {filtersActive ? (
            <Button
              onClick={() => {
                setQuery("");
                setColFilters({});
                setFormatFilter("");
                setTypeFilter("");
              }}
            >
              Clear search
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="label-tech text-mist">
            {matches.length.toLocaleString()} of {rows.length.toLocaleString()} rows // {selected.size} selected
          </span>
          <span className="flex-1" />
          <Button disabled={matches.length === 0} onClick={() => setSelected((prev) => new Set([...prev, ...matches.map((r) => r[0])]))}>
            Select all {matches.length > 0 ? matches.length.toLocaleString() : ""} shown
          </Button>
          <Button disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
            Clear selection
          </Button>
          <Button tone="danger" disabled={busy || selected.size === 0} onClick={deleteSelected}>
            Delete selected
          </Button>
        </div>
        <form
          className="flex flex-wrap items-center gap-2 border-t border-rule pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void addRow();
          }}
        >
          <TextInput value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Title of a new row" aria-label="Title of a new row" maxLength={300} className="w-72" />
          <Button tone="primary" type="submit" disabled={busy || !newTitle.trim()}>
            Add row
          </Button>
          <span className="label-tech normal-case tracking-normal text-mist-dim">
            Scanning a disc fills in far more for you; this is for fixes and odd items.
          </span>
        </form>
      </div>

      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

      {/* Grid */}
      <div className="panel clip-corner max-h-[75vh] overflow-auto">
        <table className="border-separate border-spacing-0 text-sm">
          <thead className="sticky top-0 z-20">
            <tr>
              <th className="sticky left-0 z-30 w-9 min-w-9 border-b border-rule bg-abyss px-2 py-1.5" />
              {columns.map((c, i) => {
                const col = i + 1;
                const active = sort?.col === col;
                return (
                  <th
                    key={c.field}
                    className={`border-b border-rule bg-abyss px-2 py-1.5 text-left whitespace-nowrap ${col === titleCol ? "sticky left-9 z-30" : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => setSort(active && sort?.dir === -1 ? null : { col, dir: active ? -1 : 1 })}
                      className={`label-tech block text-left text-accent hover:text-accent-hi ${col === titleCol ? "w-64" : ""}`}
                      title="Sort by this column"
                    >
                      {c.label}
                      {active ? (sort?.dir === 1 ? " ▲" : " ▼") : ""}
                    </button>
                  </th>
                );
              })}
            </tr>
            <tr>
              <th className="sticky left-0 z-30 w-9 min-w-9 border-b border-rule bg-abyss" />
              {columns.map((c, i) => (
                <th key={c.field} className={`border-b border-rule bg-abyss px-1 pb-1.5 ${i + 1 === titleCol ? "sticky left-9 z-30" : ""}`}>
                  <input
                    type="search"
                    value={colFilters[i + 1] ?? ""}
                    onChange={(e) => setColFilters((prev) => ({ ...prev, [i + 1]: e.target.value }))}
                    aria-label={`Search ${c.label}`}
                    placeholder="Search"
                    className={`${inputClass} h-7 w-full min-w-[6rem] text-xs`}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pinnedRows.length > 0 ? (
              <>
                {pinnedRows.map((row) => (
                  <GridRow key={row[0]} row={row} {...rowProps(row)} pinned />
                ))}
                <tr>
                  <td colSpan={columns.length + 1} className="border-b-2 border-accent-dim bg-accent-deep/30 px-2 py-0.5">
                    <span className="label-tech text-accent">Pinned above (selected or just added) // search results below</span>
                  </td>
                </tr>
              </>
            ) : null}
            {visible.map((row) => (
              <GridRow key={row[0]} row={row} {...rowProps(row)} />
            ))}
          </tbody>
        </table>
        {hiddenCount > 0 ? (
          <div className="flex items-center gap-3 p-3">
            <Button onClick={() => setPaging({ key: searchKey, limit: limit + PAGE })}>Show {Math.min(PAGE, hiddenCount)} more</Button>
            <span className="label-tech text-mist-dim">{hiddenCount.toLocaleString()} more match. Narrow the search to find a row faster.</span>
          </div>
        ) : null}
        {matches.length === 0 && pinnedRows.length === 0 ? <p className="p-4 text-mist">No rows match.</p> : null}
      </div>
    </div>
  );

  function rowProps(row: Row) {
    return {
      columns: columns!,
      titleCol,
      checked: selected.has(row[0]),
      onToggle: () => toggle(row[0]),
      edit: edit?.id === row[0] ? edit : null,
      startEdit: (col: number) => setEdit({ id: row[0], col, value: row[col] ?? "" }),
      changeEdit: (value: string) => setEdit((e) => (e ? { ...e, value } : e)),
      cancelEdit: () => setEdit(null),
      saveEdit: (onlyThisRow: boolean) => edit && save(edit, onlyThisRow),
      busy,
      bulkCount: selected.has(row[0]) ? selected.size : 1,
    };
  }
}

function GridRow({
  row,
  columns,
  titleCol,
  checked,
  onToggle,
  edit,
  startEdit,
  changeEdit,
  cancelEdit,
  saveEdit,
  busy,
  bulkCount,
  pinned = false,
}: {
  row: Row;
  columns: Column[];
  titleCol: number;
  checked: boolean;
  onToggle: () => void;
  edit: EditState | null;
  startEdit: (col: number) => void;
  changeEdit: (value: string) => void;
  cancelEdit: () => void;
  saveEdit: (onlyThisRow: boolean) => void;
  busy: boolean;
  bulkCount: number;
  pinned?: boolean;
}) {
  const rowBg = checked ? "bg-accent-deep/40" : pinned ? "bg-panel-hi/60" : "bg-abyss/40";
  return (
    <tr className="group">
      <td className={`sticky left-0 z-10 w-9 min-w-9 border-b border-rule px-2 py-1 ${rowBg} backdrop-blur-sm`}>
        <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Select ${row[titleCol]}`} className="accent-[var(--color-accent)]" />
      </td>
      {columns.map((c, i) => {
        const col = i + 1;
        const isTitle = col === titleCol;
        const editing = edit?.col === col;
        return (
          <td
            key={c.field}
            className={`border-b border-rule px-2 py-1 align-top ${rowBg} ${isTitle ? "sticky left-9 z-10 backdrop-blur-sm" : ""} ${editing ? "relative z-20" : ""}`}
          >
            {editing ? (
              <CellEditor
                value={edit.value}
                onChange={changeEdit}
                onCancel={cancelEdit}
                onSave={saveEdit}
                busy={busy}
                bulkCount={bulkCount}
              />
            ) : (
              // Minimum widths sit on the content: browsers ignore min-width on table cells.
              <div className={`flex items-center gap-2 ${isTitle ? "w-64" : "min-w-[8rem]"}`}>
                <button
                  type="button"
                  onClick={() => startEdit(col)}
                  title={row[col] ? `${row[col]}

Click to edit` : "Click to edit"}
                  className={`block max-w-[22rem] min-w-0 truncate text-left hover:text-accent-hi ${row[col] ? "text-chrome" : "text-mist-dim"}`}
                >
                  {row[col] || "n/a"}
                </button>
                {isTitle ? (
                  <Link
                    href={`/disc/${row[0]}`}
                    target="_blank"
                    className="label-tech ml-auto shrink-0 text-mist-dim opacity-0 group-hover:opacity-100 hover:text-accent focus-visible:opacity-100"
                  >
                    Open
                  </Link>
                ) : null}
              </div>
            )}
          </td>
        );
      })}
    </tr>
  );
}

function CellEditor({
  value,
  onChange,
  onCancel,
  onSave,
  busy,
  bulkCount,
}: {
  value: string;
  onChange: (v: string) => void;
  onCancel: () => void;
  onSave: (onlyThisRow: boolean) => void;
  busy: boolean;
  bulkCount: number;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <div className="panel clip-corner-sm absolute top-0 left-0 z-30 flex w-80 flex-col gap-2 p-2 shadow-glow">
      <input
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onSave(false);
          if (e.key === "Escape") onCancel();
        }}
        className={`${inputClass} w-full`}
        aria-label="New value"
      />
      <div className="flex flex-wrap gap-1.5">
        <Button tone="primary" disabled={busy} onClick={() => onSave(false)}>
          {bulkCount > 1 ? `Save to ${bulkCount} selected` : "Save"}
        </Button>
        {bulkCount > 1 ? (
          <Button disabled={busy} onClick={() => onSave(true)}>
            Only this row
          </Button>
        ) : null}
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p className="label-tech normal-case tracking-normal text-mist-dim">Type it as the Sheet would show it. Empty = n/a.</p>
    </div>
  );
}
