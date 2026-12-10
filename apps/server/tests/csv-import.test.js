// CSV import — DATABASE_SCHEMA.md §8.4, PRODUCT_REQUIREMENTS.md §6.7.
// Every row is validated independently; counts must always add up and no
// bad row is ever silently skipped or silently created.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import {
  startTestDb,
  stopTestDb,
  clearDb,
  makeOwner,
  authHeaders,
  inviteAndJoin,
  upgradePlan,
} from './helpers.js';
import { seedCatalog, makeProduct } from './phase2-helpers.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

const HEADER =
  'external_order_id,customer_name,phone,city,address,sku,qty,unit_price,discount,shipping,source,notes';

function row(values) {
  return values.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',');
}

function csvWith(rows) {
  return `${HEADER}\n${rows.map(row).join('\n')}\n`;
}

function importCsv(app, actor, workspaceId, csv, query = '') {
  return request(app)
    .post(`/api/v1/orders/import${query}`)
    .set(authHeaders(actor.cookies, workspaceId))
    .attach('file', Buffer.from(csv), 'orders.csv');
}

describe('csv import', () => {
  it('downloads the template with the documented columns', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .get('/api/v1/orders/import/template')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const header = res.text.split('\n')[0];
    for (const col of [
      'external_order_id',
      'customer_name',
      'phone',
      'city',
      'address',
      'sku',
      'qty',
      'unit_price',
    ]) {
      expect(header).toContain(col);
    }
  });

  it('imports valid rows: orders created with source csv, linked to the job', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const csv = csvWith([
      [
        'YC-1',
        'Fatima Zahra',
        '0612345678',
        'Casablanca',
        '12 Rue',
        variants[0].sku,
        1,
        '249',
        0,
        0,
        'csv',
        '',
      ],
      ['YC-2', 'Youssef Ali', '0699887766', 'Rabat', '5 Ave', variants[1].sku, 2, '249', 0, 0, 'csv', ''],
    ]);
    const res = await importCsv(app, owner, owner.workspace.id, csv, `?storeId=${store.id}`);
    expect(res.status).toBe(202);
    const job = res.body.data.importJob;
    expect(job.status).toBe('completed');
    expect(job.totalRows).toBe(2);
    expect(job.createdCount).toBe(2);
    expect(job.errorCount).toBe(0);
    const orders = await request(app)
      .get('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(orders.body.data).toHaveLength(2);
    expect(orders.body.data[0].source).toBe('csv');
    expect(orders.body.data[0].importId).toBe(job.id);
    expect(orders.body.data[0].importRowNumber).toBeTruthy();
    const got = await request(app)
      .get(`/api/v1/imports/${job.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(got.body.data.importJob.id).toBe(job.id);
  });

  it('bad rows are error rows with row numbers; counts always add up; nothing is silently skipped', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const csv = csvWith([
      ['YC-1', 'Good One', '0612345678', 'Casablanca', '12 Rue', variants[0].sku, 1, '249', 0, 0, 'csv', ''],
      ['YC-2', 'Bad Phone', '12345', 'Casablanca', '12 Rue', variants[0].sku, 1, '249', 0, 0, 'csv', ''],
      ['YC-3', 'Unknown Sku', '0699887766', 'Rabat', '5 Ave', 'NOPE-999', 1, '249', 0, 0, 'csv', ''],
      ['YC-4', 'Bad Qty', '0677777777', 'Agadir', '1 Bd', variants[0].sku, 0, '249', 0, 0, 'csv', ''],
      ['YC-5', 'Wrong Price', '0655555555', 'Agadir', '1 Bd', variants[0].sku, 1, '100', 0, 0, 'csv', ''],
      ['YC-1', 'Dup External', '0644444444', 'Agadir', '1 Bd', variants[0].sku, 1, '249', 0, 0, 'csv', ''],
    ]);
    const res = await importCsv(app, owner, owner.workspace.id, csv, `?storeId=${store.id}`);
    const job = res.body.data.importJob;
    expect(job.status).toBe('completed');
    expect(job.totalRows).toBe(6);
    expect(job.createdCount).toBe(1);
    expect(job.duplicateCount).toBe(1);
    expect(job.errorCount).toBe(5);
    expect(job.createdCount + job.errorCount).toBe(job.totalRows);
    const fields = job.errors.map((e) => `${e.rowNumber}:${e.field}`);
    expect(fields.join(' ')).toContain('3:phone');
    expect(fields.join(' ')).toContain('4:sku');
    expect(fields.join(' ')).toContain('5:qty');
    expect(fields.join(' ')).toContain('6:unit_price');
    expect(fields.join(' ')).toContain('7:external_order_id');
    const orders = await request(app)
      .get('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(orders.body.data).toHaveLength(1);
  });

  it('a garbage file returns a failed job with a validation report, never a 500', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .post('/api/v1/orders/import')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .attach('file', Buffer.from('this is not a csv at all\njust some text'), 'orders.csv');
    expect(res.status).toBe(202);
    const job = res.body.data.importJob;
    expect(job.status).toBe('failed');
    expect(job.errors.length).toBeGreaterThan(0);
    const empty = await request(app)
      .post('/api/v1/orders/import')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .attach('file', Buffer.from(`${HEADER}\n`), 'orders.csv');
    expect(empty.body.data.importJob.status).toBe('failed');
  });

  it('re-importing the same file imports 0 new orders (idempotent)', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const csv = csvWith([
      ['YC-1', 'Fatima', '0612345678', 'Casablanca', '12 Rue', variants[0].sku, 1, '249', 0, 0, 'csv', ''],
    ]);
    const first = await importCsv(app, owner, owner.workspace.id, csv, `?storeId=${store.id}`);
    expect(first.body.data.importJob.createdCount).toBe(1);
    const second = await importCsv(app, owner, owner.workspace.id, csv, `?storeId=${store.id}`);
    expect(second.body.data.importJob.createdCount).toBe(0);
    expect(second.body.data.importJob.duplicateCount).toBe(1);
    const orders = await request(app)
      .get('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(orders.body.data).toHaveLength(1);
  });

  it('reprocess re-runs from stored rows without re-upload and creates nothing twice', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const csv = csvWith([
      ['YC-1', 'Fatima', '0612345678', 'Casablanca', '12 Rue', variants[0].sku, 1, '249', 0, 0, 'csv', ''],
      ['YC-2', 'Bad', 'bad', 'Casablanca', '12 Rue', variants[0].sku, 1, '249', 0, 0, 'csv', ''],
    ]);
    const first = await importCsv(app, owner, owner.workspace.id, csv, `?storeId=${store.id}`);
    const jobId = first.body.data.importJob.id;
    const again = await request(app)
      .post(`/api/v1/imports/${jobId}/reprocess`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(again.status).toBe(202);
    expect(again.body.data.importJob.createdCount).toBe(0);
    expect(again.body.data.importJob.duplicateCount).toBe(1);
    expect(again.body.data.importJob.errorCount).toBe(2);
    const orders = await request(app)
      .get('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(orders.body.data).toHaveLength(1);
  });

  it('1,000-row fixture: counts add up, errors capped at 50 in the job, per-row report present', async () => {
    const owner = await makeOwner(app);
    // Phase 6 §6.6: 900 created orders exceed the free plan's 100/month.
    await upgradePlan(app, owner, owner.workspace.id, 'scale');
    const { store } = await seedCatalog(app, owner, owner.workspace.id);
    const bulk = await makeProduct(app, owner, owner.workspace.id, {
      name: 'Bulk Abaya',
      variants: [
        {
          sku: 'BULK-1',
          attributes: { colour: 'Black', size: 'M' },
          sellingPriceMinor: 24900,
          costPriceMinor: 9000,
          stockQuantity: 5000,
        },
      ],
    });
    const sku = bulk.variants[0].sku;
    const rows = [];
    for (let i = 0; i < 1000; i++) {
      const phone = `06${String(10000000 + i).padStart(8, '0')}`;
      if (i < 900) {
        rows.push([
          `EXT-${i}`,
          `Customer ${i}`,
          phone,
          'Casablanca',
          `${i} Rue`,
          sku,
          1,
          '249',
          0,
          0,
          'csv',
          '',
        ]);
      } else if (i < 950) {
        // Duplicate externalOrderId (repeats EXT-0..EXT-49).
        rows.push([
          `EXT-${i - 900}`,
          `Dup ${i}`,
          phone,
          'Casablanca',
          `${i} Rue`,
          sku,
          1,
          '249',
          0,
          0,
          'csv',
          '',
        ]);
      } else {
        // Invalid phone.
        rows.push([
          `EXT-${i}`,
          `Bad ${i}`,
          'not-a-phone',
          'Casablanca',
          `${i} Rue`,
          sku,
          1,
          '249',
          0,
          0,
          'csv',
          '',
        ]);
      }
    }
    const csv = csvWith(rows);
    const res = await importCsv(app, owner, owner.workspace.id, csv, `?storeId=${store.id}`);
    expect(res.status).toBe(202);
    const job = res.body.data.importJob;
    expect(job.totalRows).toBe(1000);
    expect(job.createdCount).toBe(900);
    expect(job.duplicateCount).toBe(50);
    expect(job.errorCount).toBe(100);
    expect(job.createdCount + job.errorCount).toBe(job.totalRows);
    expect(job.errors.length).toBeLessThanOrEqual(50);
    expect(job.errors.length).toBeGreaterThan(0);
    expect(job.errors.every((e) => Number.isInteger(e.rowNumber) && e.message)).toBe(true);
    const list = await request(app)
      .get('/api/v1/orders?limit=100')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(list.body.meta.total).toBe(900);
  }, 120000);

  it('import is Manager+; deleting a job removes the job, not the orders', async () => {
    const owner = await makeOwner(app);
    const operator = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'op@example.ma',
      role: 'operator',
    });
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const csv = csvWith([
      ['YC-1', 'Fatima', '0612345678', 'Casablanca', '12 Rue', variants[0].sku, 1, '249', 0, 0, 'csv', ''],
    ]);
    const denied = await importCsv(app, operator, owner.workspace.id, csv, `?storeId=${store.id}`);
    expect(denied.status).toBe(403);
    const ok = await importCsv(app, owner, owner.workspace.id, csv, `?storeId=${store.id}`);
    const jobId = ok.body.data.importJob.id;
    const delDenied = await request(app)
      .delete(`/api/v1/imports/${jobId}`)
      .set(authHeaders(operator.cookies, owner.workspace.id));
    expect(delDenied.status).toBe(403);
    const del = await request(app)
      .delete(`/api/v1/imports/${jobId}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(del.status).toBe(200);
    expect(del.body.data.deleted).toBe(true);
    const gone = await request(app)
      .get(`/api/v1/imports/${jobId}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(gone.status).toBe(404);
    const orders = await request(app)
      .get('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(orders.body.data).toHaveLength(1);
    const jobs = await request(app)
      .get('/api/v1/imports')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(jobs.body.data).toHaveLength(0);
  });
});
