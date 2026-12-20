import { definePlugin, callable, IconsModule } from '@steambrew/client';
import { useEffect, useState } from 'react';

// Settings are stored by the Lua backend (not localStorage) because the store
// pages run on a different origin than the Steam client UI and couldn't read them.
const GetSettings = callable<[], string>('GetSettings');
const SaveSettings = callable<[{ settings_json: string }], string>('SaveSettings');
const GetLows = callable<[{ app_ids: string }], string>('GetLows');
const GetShops = callable<[{ country: string }], string>('GetShops');

const STEAM_SHOP_ID = 61;

interface Shop {
  id: number;
  title: string;
}

function toIdList(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((v): v is number => typeof v === 'number') : [];
}

function chipStyle(enabled: boolean): Record<string, string | number> {
  return {
    padding: '4px 10px',
    fontSize: '13px',
    borderRadius: '12px',
    cursor: 'pointer',
    border: `1px solid ${enabled ? ACCENT : '#3d4450'}`,
    background: enabled ? 'rgba(103, 193, 245, 0.18)' : 'transparent',
    color: enabled ? '#ffffff' : '#6b7480',
    textDecoration: enabled ? 'none' : 'line-through',
    transition: 'background 0.15s, color 0.15s',
  };
}

const linkButtonStyle = {
  padding: '4px 10px',
  fontSize: '13px',
  border: '1px solid #3d4450',
  borderRadius: '4px',
  background: '#1a1f27',
  color: '#c6d4df',
  cursor: 'pointer',
};

const LOG_PREFIX = '[LowestPrice]';
const ACCENT = '#67c1f5';
const TEST_APP_ID = 413150; // Stardew Valley - long price history on every store

const COUNTRIES: [string, string][] = [
  ['US', 'United States (USD)'],
  ['GB', 'United Kingdom (GBP)'],
  ['DE', 'Germany (EUR)'],
  ['FR', 'France (EUR)'],
  ['NL', 'Netherlands (EUR)'],
  ['AT', 'Austria (EUR)'],
  ['CH', 'Switzerland (CHF)'],
  ['PL', 'Poland (PLN)'],
  ['SE', 'Sweden (SEK)'],
  ['NO', 'Norway (NOK)'],
  ['DK', 'Denmark (DKK)'],
  ['CA', 'Canada (CAD)'],
  ['AU', 'Australia (AUD)'],
  ['NZ', 'New Zealand (NZD)'],
  ['BR', 'Brazil (BRL)'],
  ['JP', 'Japan (JPY)'],
];

const inputStyle = {
  width: '100%',
  boxSizing: 'border-box' as const,
  padding: '8px 10px',
  fontSize: '14px',
  color: '#ffffff',
  background: '#1a1f27',
  border: '1px solid #3d4450',
  borderRadius: '4px',
  outline: 'none',
};

const labelStyle = { fontSize: '16px', color: '#ffffff' };
const hintStyle = { fontSize: '13px', color: '#8f98a0', margin: '4px 0 8px' };

function describeError(error?: string): string {
  switch (error) {
    case 'no_key':
      return 'Enter an API key first.';
    case 'invalid_key':
      return 'IsThereAnyDeal rejected this API key.';
    case 'rate_limited':
      return 'Rate limited by IsThereAnyDeal, try again in a few minutes.';
    case 'invalid_country':
      return 'Country must be a two-letter code, e.g. DE.';
    case 'network':
      return 'Could not reach IsThereAnyDeal.';
    default:
      return error ? `Error: ${error}` : 'Unknown error.';
  }
}

function SettingsPanel() {
  const [apiKey, setApiKey] = useState('');
  const [country, setCountry] = useState('US');
  const [status, setStatus] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  // Allow-list of shop ids; null = all shops count
  const [included, setIncluded] = useState<Set<number> | null>(null);
  const [legacyExcluded, setLegacyExcluded] = useState<number[]>([]);
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [shopsError, setShopsError] = useState<string | null>(null);

  useEffect(() => {
    GetSettings()
      .then((json) => {
        const s = JSON.parse(json);
        setApiKey(s.apiKey ?? '');
        setCountry(s.country ?? 'US');
        const allow = toIdList(s.includedShops);
        if (allow.length > 0) setIncluded(new Set(allow));
        else setLegacyExcluded(toIdList(s.excludedShops));
      })
      .catch((e) => console.error(LOG_PREFIX, 'Failed to load settings', e));
  }, []);

  // Convert a filter saved by the older block-list version into the allow-list
  useEffect(() => {
    if (!shops || legacyExcluded.length === 0) return;
    const blocked = new Set(legacyExcluded);
    setIncluded(new Set(shops.map((s) => s.id).filter((id) => !blocked.has(id))));
    setLegacyExcluded([]);
    setStatus({ text: 'Your shop filter was updated to the new format. Click Save to apply it.', ok: true });
  }, [shops, legacyExcluded]);

  // Shop list depends on the country (not every store sells everywhere)
  useEffect(() => {
    let cancelled = false;
    setShops(null);
    setShopsError(null);
    GetShops({ country })
      .then((json) => {
        if (cancelled) return;
        const result = JSON.parse(json);
        if (result.success && Array.isArray(result.shops)) setShops(result.shops);
        else setShopsError(describeError(result.error));
      })
      .catch((e) => {
        if (cancelled) return;
        console.error(LOG_PREFIX, 'Failed to load shops', e);
        setShopsError('Could not load the shop list.');
      });
    return () => {
      cancelled = true;
    };
  }, [country]);

  const isEnabled = (id: number) => included === null || included.has(id);

  const toggleShop = (id: number) => {
    if (!shops) return;
    const next = new Set(included ?? shops.map((s) => s.id));
    if (next.has(id)) next.delete(id);
    else next.add(id);
    // Every listed shop ticked again -> back to "all shops" (also counts delisted stores)
    setIncluded(shops.every((s) => next.has(s.id)) ? null : next);
  };

  const enableAll = () => setIncluded(null);
  const onlySteam = () => setIncluded(new Set([STEAM_SHOP_ID]));
  const enabledCount = shops ? shops.filter((s) => isEnabled(s.id)).length : 0;

  const save = async () => {
    if (included !== null && included.size === 0) {
      setStatus({ text: 'Turn on at least one shop.', ok: false });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const includedShops = included ? [...included] : [];
      const saved = JSON.parse(
        await SaveSettings({ settings_json: JSON.stringify({ apiKey, country, includedShops }) }),
      );
      if (!saved.success) {
        setStatus({ text: describeError(saved.error), ok: false });
        return;
      }
      const test = JSON.parse(await GetLows({ app_ids: String(TEST_APP_ID) }));
      if (!test.success) {
        setStatus({ text: `Saved, but the test lookup failed: ${describeError(test.error)}`, ok: false });
        return;
      }
      const low = test.lows?.[String(TEST_APP_ID)];
      const sample = low ? ` Stardew Valley's lowest: ${low.amount} ${low.currency} at ${low.shop}.` : '';
      setStatus({ text: `Saved and working.${sample}`, ok: true });
    } catch (e) {
      console.error(LOG_PREFIX, 'Save failed', e);
      setStatus({ text: 'Saving failed, see the console for details.', ok: false });
    } finally {
      setBusy(false);
    }
  };

  const countryOptions = COUNTRIES.some(([code]) => code === country) ? COUNTRIES : [[country, country] as [string, string], ...COUNTRIES];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', padding: '12px 0' }}>
      <div>
        <div style={labelStyle}>IsThereAnyDeal API key</div>
        <div style={hintStyle}>
          Free: sign in at isthereanydeal.com, open isthereanydeal.com/apps/my/, register an app and copy its API key.
        </div>
        <input
          type="text"
          spellCheck={false}
          value={apiKey}
          placeholder="Paste your API key"
          onChange={(e) => setApiKey(e.currentTarget.value)}
          style={inputStyle}
        />
      </div>

      <div>
        <div style={labelStyle}>Country / currency</div>
        <div style={hintStyle}>Prices are shown for stores selling in this country.</div>
        <select value={country} onChange={(e) => setCountry(e.currentTarget.value)} style={inputStyle}>
          {countryOptions.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <div style={labelStyle}>Shops</div>
        <div style={hintStyle}>
          Only these shops count towards the lowest price. Click a shop to turn it off or on.
          {shops && (included === null ? ' All shops count.' : ` ${enabledCount} of ${shops.length} enabled.`)}
        </div>
        <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
          <button type="button" style={linkButtonStyle} onClick={enableAll}>
            All shops
          </button>
          <button type="button" style={linkButtonStyle} onClick={onlySteam} disabled={!shops}>
            Only Steam
          </button>
        </div>
        {shopsError && <div style={{ fontSize: '13px', color: '#ff7b7b' }}>{shopsError}</div>}
        {!shops && !shopsError && <div style={hintStyle}>Loading shops…</div>}
        {shops && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {shops.map((shop) => {
              const enabled = isEnabled(shop.id);
              return (
                <button
                  key={shop.id}
                  type="button"
                  role="checkbox"
                  aria-checked={enabled}
                  style={chipStyle(enabled)}
                  onClick={() => toggleShop(shop.id)}
                >
                  {shop.title}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        <button
          type="button"
          disabled={busy}
          onClick={save}
          style={{
            padding: '8px 24px',
            fontSize: '14px',
            fontWeight: 700,
            border: 'none',
            borderRadius: '4px',
            cursor: busy ? 'default' : 'pointer',
            background: ACCENT,
            color: '#10223a',
            opacity: busy ? 0.6 : 1,
          }}
        >
          {busy ? 'Checking…' : 'Save'}
        </button>
        {status && <div style={{ fontSize: '13px', color: status.ok ? '#a4d007' : '#ff7b7b' }}>{status.text}</div>}
      </div>

      <div style={{ fontSize: '12px', color: '#556772' }}>
        Price data from IsThereAnyDeal. Reopen store pages after saving to see the changes.
      </div>
    </div>
  );
}

export default definePlugin(() => {
  console.log(LOG_PREFIX, 'Plugin loaded');

  // Millennium only registers the settings panel when title, icon and content
  // are all present. `title` isn't in the Plugin type yet.
  return {
    title: <div>Lowest Price</div>,
    icon: <IconsModule.Settings />,
    content: <SettingsPanel />,
  } as any;
});
