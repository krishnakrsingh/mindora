import { inferCSVType, parseCSV, serializeCSV } from '../src/shared/csv';
import type { PropertyDefinition } from '../src/shared/objectTypes';
import { all, transaction } from './db';
import { createObject, objectFromRow, ObjectRow, updateObject } from './objectCore';
import { createProperty, getType, listProperties } from './viewService';
import { ValidationError } from './services';

const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : value === undefined || value === null ? fallback : String(value));

function displayProperty(property: PropertyDefinition, value: unknown): string {
  if (value === null || value === undefined) return '';
  const options = property.config.options || [];
  if (property.kind === 'select' || property.kind === 'status') return options.find((option) => option.id === value)?.name || str(value);
  if (property.kind === 'multi-select' && Array.isArray(value)) return value.map((entry) => options.find((option) => option.id === entry)?.name || str(entry)).join(', ');
  if (property.kind === 'relation' && Array.isArray(value)) return value.map((id) => str(all<{ title: string }>('SELECT title FROM objects WHERE id=?', str(id))[0]?.title, str(id))).join(', ');
  if (property.kind === 'checkbox') return value === true ? 'true' : 'false';
  if (typeof value === 'object') return JSON.stringify(value);
  return str(value);
}

export function exportObjectCSV(typeId: string): string {
  getType(typeId);
  const properties = listProperties(typeId);
  const rows = all<ObjectRow>(`SELECT o.*,t.name type_name,t.icon type_icon FROM objects o JOIN object_types t ON t.id=o.type_id WHERE o.type_id=? AND o.archived_at IS NULL ORDER BY o.created_at,o.id`, typeId).map(objectFromRow);
  const headers = ['Title', ...properties.map((property) => property.name)];
  const output = rows.map((object) => {
    const row: Record<string, unknown> = { Title: object.title };
    for (const property of properties) row[property.name] = displayProperty(property, object.properties?.[property.id]);
    return row;
  });
  return serializeCSV(headers, output);
}

export interface ObjectCSVImportOptions { typeMap?: Record<string, string>; duplicate?: 'create' | 'skip' | 'update'; titleHeader?: string }

export function importObjectCSV(typeId: string, csvText: string, options: ObjectCSVImportOptions = {}): { imported: number; updated: number; skipped: number; createdProperties: string[] } {
  const type = getType(typeId);
  const parsed = parseCSV(csvText);
  if (parsed.headers.length === 0) throw new ValidationError('CSV has no headers');
  const titleKey = options.titleHeader || parsed.headers.find((header) => ['title', 'name', 'item name', 'task', 'subject'].includes(header.toLowerCase())) || parsed.headers[0];
  const createdProperties: string[] = [];
  let imported = 0; let updated = 0; let skipped = 0;
  transaction(() => {
    let properties = listProperties(typeId);
    const byName = new Map(properties.map((property) => [property.name.toLowerCase(), property]));
    for (const header of parsed.headers.filter((entry) => entry !== titleKey)) {
      if (byName.has(header.toLowerCase())) continue;
      const values = parsed.rows.map((row) => row[header] || '');
      const inferred = options.typeMap?.[header] || inferCSVType(values);
      const kind = ['number', 'checkbox', 'date', 'url', 'email', 'select', 'multi-select'].includes(inferred) ? inferred : 'text';
      const config: Record<string, unknown> = {};
      if (kind === 'select' || kind === 'multi-select') {
        const unique = [...new Set(values.flatMap((value) => value.split(',').map((entry) => entry.trim())).filter(Boolean))].slice(0, 200);
        config.options = unique.map((name, index) => ({ id: `opt-csv-${index + 1}`, name, color: '#64748b' }));
      }
      const property = createProperty(typeId, { name: header, kind: kind as PropertyDefinition['kind'], config });
      properties = [...properties, property];
      byName.set(header.toLowerCase(), property);
      createdProperties.push(header);
    }
    const existing = all<ObjectRow>(`SELECT o.*,t.name type_name,t.icon type_icon FROM objects o JOIN object_types t ON t.id=o.type_id WHERE o.type_id=? AND o.archived_at IS NULL`, typeId).map(objectFromRow);
    const byTitle = new Map(existing.map((object) => [object.title.toLowerCase(), object]));
    const errors: string[] = [];
    parsed.rows.forEach((row, index) => {
      const title = (row[titleKey] || row[parsed.headers[0]] || `Imported ${index + 1}`).trim();
      const values: Record<string, unknown> = {};
      for (const header of parsed.headers) {
        if (header === titleKey) continue;
        const property = byName.get(header.toLowerCase());
        if (!property || ['formula', 'rollup', 'relation'].includes(property.kind)) continue;
        const raw = row[header]; if (raw === undefined || raw === '') continue;
        if (property.kind === 'number') { const number = Number(raw); if (!Number.isFinite(number)) { errors.push(`Row ${index + 2}: ${header} is not a number`); continue; } values[property.id] = number; }
        else if (property.kind === 'checkbox') values[property.id] = /^(true|yes|1|checked)$/i.test(raw);
        else if (property.kind === 'multi-select') values[property.id] = raw.split(',').map((entry) => entry.trim()).filter(Boolean);
        else values[property.id] = raw;
      }
      const existingObject = byTitle.get(title.toLowerCase());
      try {
        if (existingObject) {
          if (options.duplicate === 'skip') { skipped++; return; }
          if (options.duplicate === 'update') { updateObject(existingObject.id, { title, properties: values }); updated++; return; }
        }
        const created = createObject({ workspaceId: type.workspaceId, typeId, title, properties: values });
        byTitle.set(title.toLowerCase(), created);
        imported++;
      } catch (error) {
        errors.push(`Row ${index + 2}: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
    if (errors.length) throw new ValidationError(`CSV import rolled back: ${errors.slice(0, 10).join('; ')}`);
  });
  return { imported, updated, skipped, createdProperties };
}

