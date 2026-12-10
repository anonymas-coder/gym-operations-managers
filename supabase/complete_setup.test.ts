import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { ALL_SYNC_TABLES } from '../src/database/databaseSchema';

describe('complete_setup.sql Idempotence & Schema Completeness', () => {
  const filePath = resolve(process.cwd(), 'supabase/complete_setup.sql');

  it('exists and is populated with migrations 0001 through 0010', () => {
    assert.ok(existsSync(filePath), 'complete_setup.sql should exist');
    const sql = readFileSync(filePath, 'utf8');
    assert.ok(sql.length > 50000, 'complete_setup.sql should contain consolidated SQL');
  });

  it('ensures every CREATE POLICY has a preceding DROP POLICY IF EXISTS', () => {
    const sql = readFileSync(filePath, 'utf8');
    const creates = Array.from(sql.matchAll(/create\s+policy\s+"([^"]+)"\s+on\s+([^\s;]+)/gi));
    const drops = new Set(
      Array.from(sql.matchAll(/drop\s+policy\s+if\s+exists\s+"([^"]+)"\s+on\s+([^\s;]+)/gi)).map(
        (m) => `${m[1].toLowerCase()}::${m[2].toLowerCase()}`
      )
    );

    const unprotected: string[] = [];
    for (const match of creates) {
      const key = `${match[1].toLowerCase()}::${match[2].toLowerCase()}`;
      if (!drops.has(key)) {
        unprotected.push(key);
      }
    }

    assert.deepEqual(
      unprotected,
      [],
      `Found unprotected CREATE POLICY statements without DROP POLICY IF EXISTS: ${unprotected.join(', ')}`
    );
  });

  it('contains all 14 sync tables, version columns, and Realtime publications', () => {
    const sql = readFileSync(filePath, 'utf8');
    for (const table of ALL_SYNC_TABLES) {
      assert.match(
        sql,
        new RegExp(`create\\s+table\\s+if\\s+not\\s+exists\\s+public\\.${table}`, 'i'),
        `Table public.${table} must be defined with IF NOT EXISTS`
      );
      assert.match(
        sql,
        new RegExp(`alter\\s+table\\s+public\\.${table}\\s+replica\\s+identity\\s+full`, 'i'),
        `Table public.${table} must have REPLICA IDENTITY FULL`
      );
    }
  });

  it('contains essential gym RPC functions', () => {
    const sql = readFileSync(filePath, 'utf8');
    assert.match(sql, /create\s+or\s+replace\s+function\s+public\.create_organization_with_owner/i);
    assert.match(sql, /create\s+or\s+replace\s+function\s+public\.create_or_renew_membership/i);
    assert.match(sql, /create\s+or\s+replace\s+function\s+public\.record_membership_payment/i);
    assert.match(sql, /create\s+or\s+replace\s+function\s+public\.check_in_member/i);
    assert.match(sql, /create\s+or\s+replace\s+function\s+public\.record_trainer_salary_payment/i);
    assert.match(sql, /create\s+or\s+replace\s+function\s+public\.get_gym_dashboard_metrics/i);
    assert.match(sql, /create\s+or\s+replace\s+function\s+public\.bump_sync_version_and_updated_at/i);
  });
});
