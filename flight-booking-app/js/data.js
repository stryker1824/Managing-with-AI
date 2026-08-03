/* 60K and More — flight generation + weather/pricing math. Reference data
 * (airports, airlines, fleet) now lives in SQLite and is loaded at startup
 * via loadReferenceData() below; everything else here is still pure
 * client-side computation (flights are synthetic, not real inventory). */

// Populated by loadReferenceData() from GET /api/airports — mutated in place
// (not reassigned) so every function that closes over these bindings sees
// the loaded data once the initial fetch resolves.
const AIRPORTS = [];
const AIRLINES = [];

/** Fetches reference data from the Flask/SQLite backend and fills AIRPORTS
 * and AIRLINES in place. Must be awaited before any search/booking UI runs. */
async function loadReferenceData() {
  const [airportsRes, airlinesRes] = await Promise.all([fetch("/api/airports"), fetch("/api/airlines")]);
  if (!airportsRes.ok || !airlinesRes.ok) {
    throw new Error("Failed to load reference data from the server.");
  }
  const airports = await airportsRes.json();
  const airlines = await airlinesRes.json();
  AIRPORTS.push(...airports);
  AIRLINES.push(...airlines);
}

const WEATHER_ICONS = {
  Sunny: "☀️",
  "Partly Cloudy": "⛅",
  Cloudy: "☁️",
  Rain: "🌧️",
  Thunderstorms: "⛈️",
  Snow: "❄️",
};

const FORECAST_WINDOW_DAYS = 10;

const CABIN_MULTIPLIER = {
  economy: 1,
  premium: 1.6,
  business: 2.8,
  first: 4.2,
};

const CABIN_LABELS = {
  economy: "Economy",
  premium: "Premium Economy",
  business: "Business",
  first: "First Class",
};

function findAirport(code) {
  return AIRPORTS.find((a) => a.code === code);
}

/** Great-circle distance in miles between two airports, used to derive a
 * realistic flight duration instead of an arbitrary one. */
function airportDistanceMiles(a, b) {
  const R = 3958.8;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLon * sinLon;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function hashString(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h << 5) - h + str.charCodeAt(i);
    h |= 0;
  }
  return Math.abs(h);
}

function seededRandom(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return function () {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function formatTime(minutesFromMidnight) {
  const d = Math.floor(minutesFromMidnight / 60) % 24;
  const m = minutesFromMidnight % 60;
  const period = d >= 12 ? "PM" : "AM";
  let h12 = d % 12;
  if (h12 === 0) h12 = 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function formatDuration(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
}

function formatMoney(n) {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

function formatDateLong(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function buildFareTiers(basicPrice) {
  return {
    basic: {
      label: "Basic",
      price: basicPrice,
      carryOn: false,
      checkedBag: 0,
      changes: false,
      refundable: false,
      seatSelection: false,
    },
    standard: {
      label: "Standard",
      price: basicPrice * 1.32,
      carryOn: true,
      checkedBag: 1,
      changes: true,
      refundable: false,
      seatSelection: true,
    },
    flex: {
      label: "Flex",
      price: basicPrice * 1.78,
      carryOn: true,
      checkedBag: 2,
      changes: true,
      refundable: true,
      seatSelection: true,
    },
  };
}

/** Turns seeded rows from GET /api/flights (real SQLite schedule data) into
 * bookable flight instances for the requested date — pricing/amenities get a
 * small date-seeded variance so the same route+date is stable across reloads,
 * same spirit as the procedural generator below. */
async function fetchSeededFlights(originCode, destCode, dateStr, cabinClass) {
  const res = await fetch(`/api/flights?origin=${encodeURIComponent(originCode)}&destination=${encodeURIComponent(destCode)}`);
  if (!res.ok) return [];
  const rows = await res.json();
  if (!rows.length) return [];

  const cabinMult = CABIN_MULTIPLIER[cabinClass] || 1;
  return rows.map((row) => {
    const airline = AIRLINES.find((a) => a.code === row.airlineCode);
    const fleetMatch = airline && airline.fleet.find((f) => f.model === row.aircraftModel);
    const aircraft = fleetMatch || { model: row.aircraftModel, family: row.aircraftModel, range: "narrow" };
    const rng = seededRandom(hashString(`${row.flightNumber}-${dateStr}`) || 1);

    const arriveMinutesRaw = row.departMinutes + row.duration;
    const priceNoise = 0.9 + rng() * 0.25;
    const nonstopPremium = row.stops === 0 ? 1.08 : 1;
    const basicPrice = row.basePrice * cabinMult * priceNoise * nonstopPremium;

    return {
      id: `${row.flightNumber}-${dateStr}`,
      airline,
      flightNumber: row.flightNumber,
      aircraft,
      origin: row.origin,
      destination: row.destination,
      departMinutes: row.departMinutes,
      arriveMinutes: arriveMinutesRaw % 1440,
      nextDay: arriveMinutesRaw >= 1440,
      duration: row.duration,
      stops: row.stops,
      stopAirports: row.stopAirports,
      seatsLeft: row.seatsAvailable,
      amenities: {
        wifi: rng() < 0.75,
        power: rng() < 0.65,
        meal: row.duration > 210 || cabinClass !== "economy" || rng() < 0.3,
        entertainment: rng() < 0.7,
      },
      fares: buildFareTiers(basicPrice),
    };
  });
}

/** Public entry point used by the app: seeded (real SQLite) flights for the
 * route always appear first, topped up with procedurally generated flights
 * for variety/volume — every route stays browsable even if it has no seed data. */
async function generateFlights(originCode, destCode, dateStr, cabinClass) {
  const seeded = await fetchSeededFlights(originCode, destCode, dateStr, cabinClass);
  const procedural = generateProceduralFlights(originCode, destCode, dateStr, cabinClass);
  return [...seeded, ...procedural].sort((a, b) => a.departMinutes - b.departMinutes);
}

/**
 * Deterministic-ish mock flight generator: same route+date always yields the
 * same base set, so results feel stable while browsing rather than reshuffling.
 */
function generateProceduralFlights(originCode, destCode, dateStr, cabinClass) {
  const seedBase = hashString(`${originCode}-${destCode}-${dateStr}`);
  const rng = seededRandom(seedBase || 1);
  const count = 10 + Math.floor(rng() * 5); // 10-14 flights
  const originAirport = findAirport(originCode);
  const destAirport = findAirport(destCode);
  const distanceMiles = airportDistanceMiles(originAirport, destAirport);
  const baseDuration = Math.round((distanceMiles / 500) * 60) + 40; // ~500mph cruise + taxi/climb/descent buffer
  const cabinMult = CABIN_MULTIPLIER[cabinClass] || 1;

  const isDomestic = originAirport.country === "USA" && destAirport.country === "USA";
  const eligibleAirlines = AIRLINES.filter((a) => isDomestic || a.international);

  const flights = [];
  for (let i = 0; i < count; i++) {
    const airline = eligibleAirlines[Math.floor(rng() * eligibleAirlines.length)];
    const flightNumber = `${airline.code}${100 + Math.floor(rng() * 900)}`;
    const departMinutes = 300 + Math.floor(rng() * 1080); // 5:00am - 11:00pm

    const stopRoll = rng();
    const stops = stopRoll < 0.45 ? 0 : stopRoll < 0.8 ? 1 : 2;
    const layoverMinutes = stops * (45 + Math.floor(rng() * 75));
    const durationVariance = Math.floor((rng() - 0.5) * 40);
    const duration = Math.max(60, baseDuration + durationVariance + layoverMinutes);

    const arriveMinutesRaw = departMinutes + duration;
    const nextDay = arriveMinutesRaw >= 1440;

    const priceNoise = 0.85 + rng() * 0.4;
    const nonstopPremium = stops === 0 ? 1.12 : 1;
    const basePrice = (55 + duration * 0.62) * cabinMult * priceNoise * nonstopPremium;

    const seatsLeft = 1 + Math.floor(rng() * 9);

    const amenities = {
      wifi: rng() < 0.72,
      power: rng() < 0.6,
      meal: duration > 210 || cabinClass !== "economy" || rng() < 0.3,
      entertainment: rng() < 0.65,
    };

    let stopAirports = [];
    if (stops > 0) {
      // Only consider airports that add a small detour, so connections look
      // like plausible routings instead of e.g. JFK-LAX via Dubai.
      const pool = AIRPORTS.filter((a) => a.code !== originCode && a.code !== destCode)
        .map((a) => ({ code: a.code, detour: airportDistanceMiles(originAirport, a) + airportDistanceMiles(a, destAirport) }))
        .sort((x, y) => x.detour - y.detour)
        .slice(0, 6);
      for (let s = 0; s < stops; s++) {
        stopAirports.push(pool[Math.floor(rng() * pool.length)].code);
      }
    }

    const aircraft = pickAircraft(rng, airline, duration);

    flights.push({
      id: `${flightNumber}-${dateStr}-${i}`,
      airline,
      flightNumber,
      aircraft,
      origin: originCode,
      destination: destCode,
      departMinutes,
      arriveMinutes: arriveMinutesRaw % 1440,
      nextDay,
      duration,
      stops,
      stopAirports,
      seatsLeft,
      amenities,
      fares: buildFareTiers(basePrice),
    });
  }

  return flights.sort((a, b) => a.departMinutes - b.departMinutes);
}

/** Picks an aircraft from the operating airline's actual fleet, matched to the
 * flight's duration (regional hops get small jets, long-haul gets widebodies),
 * falling back to whatever that carrier flies if it has nothing in that class
 * (e.g. Southwest never needs a widebody match). */
function pickAircraft(rng, airline, durationMinutes) {
  const rangeNeeded = durationMinutes >= 360 ? "wide" : durationMinutes >= 150 ? "narrow" : "regional";
  let pool = airline.fleet.filter((a) => a.range === rangeNeeded);
  if (!pool.length) pool = airline.fleet.filter((a) => a.range === "narrow");
  if (!pool.length) pool = airline.fleet;
  return pool[Math.floor(rng() * pool.length)];
}

function getMonthlyAvgTempF(airport, month) {
  const peakMonth = airport.lat >= 0 ? 7 : 1; // Southern hemisphere summer peaks in January
  const angle = (((month - peakMonth + 12) % 12) / 12) * 2 * Math.PI;
  return airport.avgTempF + airport.tempSwing * Math.cos(angle);
}

/**
 * Mock weather for an airport on a given date. Within FORECAST_WINDOW_DAYS of
 * today it behaves like a "live" day-specific forecast (wider variance);
 * beyond that window it falls back to a seasonal outlook (tighter variance,
 * clearly labeled), since real forecasts don't reach that far out either.
 */
function getWeatherForAirport(airportCode, dateStr, daysOut) {
  const airport = findAirport(airportCode);
  if (!airport) return null;
  const date = new Date(dateStr + "T00:00:00");
  const month = date.getMonth() + 1;
  const monthlyAvg = getMonthlyAvgTempF(airport, month);

  const rng = seededRandom(hashString(airport.code + dateStr) + 11);
  const isForecast = daysOut !== null && daysOut >= 0 && daysOut <= FORECAST_WINDOW_DAYS;
  const variance = isForecast ? (rng() - 0.5) * 16 : (rng() - 0.5) * 6;

  const highF = Math.round(monthlyAvg + airport.tempSwing * 0.12 + variance);
  const spread = 10 + Math.round(airport.tempSwing * 0.15) + Math.round(rng() * 6);
  const lowF = highF - spread;

  const roll = rng();
  const rain = airport.rainChance;
  let condition;
  if (highF <= 33 && roll < rain) condition = "Snow";
  else if (roll < rain * 0.35) condition = "Thunderstorms";
  else if (roll < rain) condition = "Rain";
  else if (roll < rain + 0.22) condition = "Cloudy";
  else if (roll < rain + 0.45) condition = "Partly Cloudy";
  else condition = "Sunny";

  return {
    airport,
    highF,
    lowF,
    highC: Math.round(((highF - 32) * 5) / 9),
    lowC: Math.round(((lowF - 32) * 5) / 9),
    condition,
    icon: WEATHER_ICONS[condition],
    isForecast,
    daysOut,
  };
}

/** Lightens (positive percent) or darkens (negative) a hex color, used to
 * build a two-tone "livery" gradient for airline badges from a single brand color. */
function shadeColor(hex, percent) {
  const num = parseInt(hex.replace("#", ""), 16);
  const amt = Math.round(2.55 * percent);
  const r = Math.max(0, Math.min(255, (num >> 16) + amt));
  const g = Math.max(0, Math.min(255, ((num >> 8) & 0x00ff) + amt));
  const b = Math.max(0, Math.min(255, (num & 0x0000ff) + amt));
  return "#" + (0x1000000 + r * 0x10000 + g * 0x100 + b).toString(16).slice(1);
}

/* Small inline plane glyph reused next to aircraft model names throughout the
 * site (results, confirmation, trip summary, My Trips) — same mark as the
 * header logo, for a consistent visual language rather than a generic icon. */
const AIRCRAFT_GLYPH =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" style="vertical-align:-2px;margin-right:3px" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M21.5 15.5L14 13V6.5C14 5.4 13.1 4.5 12 4.5C10.9 4.5 10 5.4 10 6.5V13L2.5 15.5V17.5L10 15.5V19.5L7.5 21V22.5L12 21.5L16.5 22.5V21L14 19.5V15.5L21.5 17.5V15.5Z" fill="currentColor"/></svg>';

/** Builds an airline "emblem" badge — a two-tone gradient tile (derived from
 * the airline's single brand color) with its code, standing in for a real
 * logo without reproducing any airline's actual trademarked artwork.
 * size "sm" renders a small inline variant for use within a line of text. */
function airlineBadgeHTML(airline, size) {
  const cls = size === "sm" ? "airline-badge sm" : "airline-badge";
  const gradient = `linear-gradient(135deg, ${airline.color} 0%, ${shadeColor(airline.color, -22)} 100%)`;
  return `<span class="${cls}" style="background:${gradient}">${airline.code}</span>`;
}

function generateBookingReference(seed) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const rng = seededRandom((seed || 1) + 7919);
  let ref = "";
  for (let i = 0; i < 6; i++) {
    ref += chars[Math.floor(rng() * chars.length)];
  }
  return ref;
}
