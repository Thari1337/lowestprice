--[[
    Storage helpers: settings and cache persisted as JSON files in the
    plugin's own folder (next to plugin.json).
]]

local json = require("json")
local logger = require("logger")
local millennium = require("millennium")

local M = {}

M.DEFAULT_SETTINGS = {
    apiKey = "",
    country = "US",
    includedShops = {}, -- ITAD shop ids that count; empty = all shops
    excludedShops = {}, -- legacy (pre allow-list); only read so the settings page can convert it
}

-- Resolve the plugin root from this file's location (<root>/backend/storage.lua)
local function plugin_root()
    local info = debug and debug.getinfo and debug.getinfo(1, "S")
    local source = info and info.source or ""
    if source:sub(1, 1) == "@" then
        local dir = source:sub(2):gsub("\\", "/"):match("^(.*)/backend/[^/]+$")
        if dir then
            return dir
        end
    end
    return millennium.get_install_path() .. "/plugins/LowestPrice"
end

local ROOT = plugin_root()

local function read_json(name)
    local file = io.open(ROOT .. "/" .. name, "r")
    if not file then
        return nil
    end
    local content = file:read("*a")
    file:close()
    local ok, parsed = pcall(json.decode, content)
    if not ok or type(parsed) ~= "table" then
        logger:info("LowestPrice: ignoring unreadable " .. name)
        return nil
    end
    return parsed
end

local function write_json(name, value)
    local file, err = io.open(ROOT .. "/" .. name, "w")
    if not file then
        logger:error("LowestPrice: failed to write " .. name .. ": " .. tostring(err))
        return false
    end
    file:write(json.encode(value))
    file:close()
    return true
end

function M.load_settings()
    local saved = read_json("settings.json") or {}
    local result = {}
    for k, v in pairs(M.DEFAULT_SETTINGS) do
        if type(saved[k]) == type(v) then
            result[k] = saved[k]
        else
            result[k] = v
        end
    end
    return result
end

function M.save_settings(settings)
    return write_json("settings.json", settings)
end

function M.load_cache()
    local saved = read_json("cache.json") or {}
    return {
        ids = type(saved.ids) == "table" and saved.ids or {},
        lows = type(saved.lows) == "table" and saved.lows or {},
    }
end

function M.save_cache(cache)
    return write_json("cache.json", cache)
end

return M
