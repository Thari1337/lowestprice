--[[
    IsThereAnyDeal API v2 client (https://docs.isthereanydeal.com/)

    - POST /lookup/id/shop/61/v1      body: ["app/730", ...]  -> { "app/730": "<uuid>" | null }
    - POST /games/storelow/v2?country=XX  body: ["<uuid>", ...] (max 200)
        -> [ { id, lows = [ { shop = {id, name}, price = {amount, currency}, cut, timestamp } ] } ]
    - GET  /service/shops/v1?country=XX  -> [ { id, title, ... } ]
]]

local http = require("http")
local json = require("json")

local M = {}

M.BASE_URL = "https://api.isthereanydeal.com"
M.STEAM_SHOP_ID = 61
M.BATCH_SIZE = 200
M.TIMEOUT = 15

local function url_encode(s)
    return (tostring(s):gsub("[^%w%-_%.~]", function(c)
        return string.format("%%%02X", string.byte(c))
    end))
end

local function post_json(path, query, body)
    local url = M.BASE_URL .. path .. "?" .. query
    local response, err = http.request(url, {
        method = "POST",
        headers = { ["Content-Type"] = "application/json", ["Accept"] = "application/json" },
        data = json.encode(body),
        timeout = M.TIMEOUT,
    })

    if not response then
        return nil, "network"
    end
    if response.status == 401 or response.status == 403 then
        return nil, "invalid_key"
    end
    if response.status == 429 then
        return nil, "rate_limited"
    end
    if response.status ~= 200 then
        return nil, "HTTP " .. tostring(response.status)
    end

    local ok, data = pcall(json.decode, response.body)
    if not ok or type(data) ~= "table" then
        return nil, "invalid_response"
    end
    return data, nil
end

-- app_ids: list of numbers. Returns map app_id(number) -> uuid string or false (not on ITAD).
function M.lookup_ids(api_key, app_ids)
    local result = {}
    for i = 1, #app_ids, M.BATCH_SIZE do
        local body = {}
        for j = i, math.min(i + M.BATCH_SIZE - 1, #app_ids) do
            body[#body + 1] = "app/" .. tostring(app_ids[j])
        end

        local data, err = post_json("/lookup/id/shop/" .. M.STEAM_SHOP_ID .. "/v1", "key=" .. url_encode(api_key), body)
        if not data then
            return nil, err
        end

        for _, shop_id in ipairs(body) do
            local gid = data[shop_id]
            local app_id = tonumber(shop_id:match("^app/(%d+)$"))
            if app_id then
                result[app_id] = (type(gid) == "string" and gid ~= "") and gid or false
            end
        end
    end
    return result, nil
end

-- Historical low per store, so the shop filter can be applied locally without refetching.
-- gids: list of uuid strings. Returns map gid -> list of
--   { s = shop id, n = shop name, a = amount, c = currency, cut = percent, ts = timestamp }
-- (empty list when ITAD has no price history for the game).
function M.store_lows(api_key, country, gids)
    local result = {}
    for i = 1, #gids, M.BATCH_SIZE do
        local body = {}
        for j = i, math.min(i + M.BATCH_SIZE - 1, #gids) do
            body[#body + 1] = gids[j]
            result[gids[j]] = {}
        end

        local query = "key=" .. url_encode(api_key) .. "&country=" .. url_encode(country)
        local data, err = post_json("/games/storelow/v2", query, body)
        if not data then
            return nil, err
        end

        for _, entry in ipairs(data) do
            if type(entry) == "table" and type(entry.id) == "string" and type(entry.lows) == "table" then
                local stores = {}
                for _, low in ipairs(entry.lows) do
                    if type(low) == "table" and type(low.shop) == "table" and type(low.shop.id) == "number"
                        and type(low.price) == "table" and type(low.price.amount) == "number" then
                        stores[#stores + 1] = {
                            s = low.shop.id,
                            n = type(low.shop.name) == "string" and low.shop.name or "",
                            a = low.price.amount,
                            c = type(low.price.currency) == "string" and low.price.currency or "",
                            cut = type(low.cut) == "number" and low.cut or nil,
                            ts = type(low.timestamp) == "string" and low.timestamp or "",
                        }
                    end
                end
                result[entry.id] = stores
            end
        end
    end
    return result, nil
end

-- Active shops for a country: list of { id, title }, sorted by title. No API key needed.
function M.shops(country)
    local response, err = http.get(M.BASE_URL .. "/service/shops/v1?country=" .. url_encode(country), { timeout = M.TIMEOUT })
    if not response then
        return nil, "network"
    end
    if response.status ~= 200 then
        return nil, "HTTP " .. tostring(response.status)
    end
    local ok, data = pcall(json.decode, response.body)
    if not ok or type(data) ~= "table" then
        return nil, "invalid_response"
    end
    local list = {}
    for _, shop in ipairs(data) do
        if type(shop) == "table" and type(shop.id) == "number" and type(shop.title) == "string" then
            list[#list + 1] = { id = shop.id, title = shop.title }
        end
    end
    table.sort(list, function(a, b)
        return a.title:lower() < b.title:lower()
    end)
    return list, nil
end

return M
