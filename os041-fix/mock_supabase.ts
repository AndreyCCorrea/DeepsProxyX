// Mock do @supabase/supabase-js para os harnesses de regressao da OS #041.
const g = globalThis as any;
g.__sb = g.__sb ?? {
  user: { id: 'u1' },
  rows: {},
  updates: [],
  inserts: [],
  errors: {},
  reads: 0,
};

class Query {
  table: string;
  op: string | null = null;
  payload: any = null;
  filters: Array<[string, unknown]> = [];

  constructor(table: string) {
    this.table = table;
  }
  select() {
    return this;
  }
  insert(payload: any) {
    this.op = 'insert';
    this.payload = payload;
    return this;
  }
  update(payload: any) {
    this.op = 'update';
    this.payload = payload;
    return this;
  }
  eq(col: string, valor: unknown) {
    this.filters.push([col, valor]);
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  match(row: any) {
    return this.filters.every(([col, valor]) => row[col] === valor);
  }
  rows() {
    return (g.__sb.rows[this.table] ?? []) as any[];
  }
  registrarLeitura() {
    if (this.op === null) g.__sb.reads += 1;
  }
  runSingle() {
    this.registrarLeitura();
    if (g.__sb.errors[this.table]) {
      return Promise.resolve({ data: null, error: { message: g.__sb.errors[this.table] } });
    }
    if (this.op === 'insert') {
      const row = { id: `id-${this.rows().length + 1}`, ...this.payload };
      g.__sb.rows[this.table] = [...this.rows(), row];
      g.__sb.inserts.push({ table: this.table, payload: this.payload, row });
      return Promise.resolve({ data: row, error: null });
    }
    if (this.op === 'update') {
      for (const row of this.rows()) {
        if (this.match(row)) Object.assign(row, this.payload);
      }
      g.__sb.updates.push({ table: this.table, payload: this.payload, filters: this.filters });
      return Promise.resolve({ data: null, error: null });
    }
    const encontrados = this.rows().filter((row) => this.match(row));
    return Promise.resolve({ data: encontrados[0] ?? null, error: null });
  }
  maybeSingle() {
    return this.runSingle();
  }
  single() {
    return this.runSingle();
  }
  then(resolve: any, reject: any) {
    this.registrarLeitura();
    if (this.op === 'update') return this.runSingle().then(resolve, reject);
    if (this.op === 'insert') return this.runSingle().then(resolve, reject);
    if (g.__sb.errors[this.table]) {
      return Promise.resolve({ data: null, error: { message: g.__sb.errors[this.table] } }).then(
        resolve,
        reject,
      );
    }
    return Promise.resolve({ data: this.rows().filter((row) => this.match(row)), error: null }).then(
      resolve,
      reject,
    );
  }
}

export function createClient() {
  return {
    auth: {
      getUser: () => Promise.resolve({ data: { user: g.__sb.user }, error: null }),
    },
    from: (table: string) => new Query(table),
  };
}
