--[[
    LowestPrice - Plugin Entry Point

    Looks up a Steam game's historical low price on IsThereAnyDeal and hands
    it to the store-page (webkit) and settings (frontend) scripts.
    Results are cached in memory and on disk to stay well inside ITAD's limits.
]]

local logger = require("logger")
local millennium = require("millennium")
local json = require("json")
local itad = require("itad")
local storage = require("storage")

local ID_TTL_SECONDS = 30 * 24 * 3600 -- Steam app -> ITAD id mappings rarely change
local MISSING_ID_TTL_SECONDS = 24 * 3600 -- retry unknown games daily
local LOW_TTL_SECONDS = 12 * 3600 -- historical lows only change during sales

local settings = storage.load_settings()
-- ids[app_id string] = { gid = uuid | false, t = fetched_at }
-- lows[country][gid] = { low = record | false, t = fetched_at }
local cache = storage.load_cache()

local function is_fresh(entry, ttl, now)
    return type(entry) == "table" and type(entry.t) == "number" and (now - entry.t) < ttl
end

local function parse_app_ids(app_ids)
    local list, seen = {}, {}
    for id in tostring(app_ids or ""):gmatch("%d+") do
        local n = tonumber(id)
        if n and not seen[n] then
            seen[n] = true
            list[#list + 1] = n
        end
    end
    return list
end

local function get_lows(app_id_list)
    if settings.apiKey == "" then
        return { success = false, error = "no_key" }
    end

    local now = os.time()
    local dirty = false
    local country = settings.country

    -- 1. Resolve Steam app ids to ITAD game ids
    local missing_ids = {}
    for _, app_id in ipairs(app_id_list) do
        local entry = cache.ids[tostring(app_id)]
        local ttl = (entry and entry.gid) and ID_TTL_SECONDS or MISSING_ID_TTL_SECONDS
        if not is_fresh(entry, ttl, now) then
            missing_ids[#missing_ids + 1] = app_id
        end
    end

    if #missing_ids > 0 then
        local found, err = itad.lookup_ids(settings.apiKey, missing_ids)
        if not found then
            return { success = false, error = err }
        end
        for app_id, gid in pairs(found) do
            cache.ids[tostring(app_id)] = { gid = gid, t = now }
        end
        dirty = true
    end

    -- 2. Fetch historical lows for ids we don't have fresh data for
    cache.lows[country] = cache.lows[country] or {}
    local country_lows = cache.lows[country]
    local missing_lows, queued = {}, {}
    for _, app_id in ipairs(app_id_list) do
        local entry = cache.ids[tostring(app_id)]
        local gid = entry and entry.gid
        if type(gid) == "string" and not queued[gid] and not is_fresh(country_lows[gid], LOW_TTL_SECONDS, now) then
            queued[gid] = true
            missing_lows[#missing_lows + 1] = gid
        end
    end

    if #missing_lows > 0 then
        local lows, err = itad.history_lows(settings.apiKey, country, missing_lows)
        if not lows then
            return { success = false, error = err }
        end
        for gid, low in pairs(lows) do
            country_lows[gid] = { low = low, t = now }
        end
        dirty = true
    end

    if dirty then
        storage.save_cache(cache)
    end

    -- 3. Build the response keyed by app id
    local result = {}
    for _, app_id in ipairs(app_id_list) do
        local entry = cache.ids[tostring(app_id)]
        local gid = entry and entry.gid
        local low_entry = type(gid) == "string" and country_lows[gid] or nil
        if low_entry and type(low_entry.low) == "table" then
            result[tostring(app_id)] = low_entry.low
        else
            result[tostring(app_id)] = false
        end
    end

    return { success = true, lows = result }
end

-- Called by the store pages: app_ids is a comma-separated list of Steam app ids
function GetLows(app_ids)
    local ok, result = pcall(function()
        return json.encode(get_lows(parse_app_ids(app_ids)))
    end)
    if not ok then
        logger:error("LowestPrice GetLows error: " .. tostring(result))
        return json.encode({ success = false, error = tostring(result) })
    end
    return result
end

-- Called by the settings page
function GetSettings()
    return json.encode({ apiKey = settings.apiKey, country = settings.country })
end

-- settings_json: '{"apiKey": "...", "country": "DE"}'
function SaveSettings(settings_json)
    local ok, result = pcall(function()
        local parsed_ok, input = pcall(json.decode, settings_json or "")
        if not parsed_ok or type(input) ~= "table" then
            return json.encode({ success = false, error = "invalid_input" })
        end
        local raw_key = type(input.apiKey) == "string" and input.apiKey or ""
        local key = raw_key:gsub("^%s+", ""):gsub("%s+$", "")
        local cc = (type(input.country) == "string" and input.country or ""):upper()
        if not cc:match("^%a%a$") then
            return json.encode({ success = false, error = "invalid_country" })
        end
        settings = { apiKey = key, country = cc }
        if not storage.save_settings(settings) then
            return json.encode({ success = false, error = "write_failed" })
        end
        return json.encode({ success = true })
    end)
    if not ok then
        logger:error("LowestPrice SaveSettings error: " .. tostring(result))
        return json.encode({ success = false, error = tostring(result) })
    end
    return result
end

local function on_load()
    logger:info("LowestPrice plugin loaded, Millennium " .. millennium.version())
    millennium.ready()
end

local function on_unload()
    logger:info("LowestPrice plugin unloaded")
end

return {
    on_load = on_load,
    on_unload = on_unload,
    GetLows = GetLows,
    GetSettings = GetSettings,
    SaveSettings = SaveSettings,
}
