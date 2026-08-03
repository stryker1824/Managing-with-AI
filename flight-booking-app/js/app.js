/* 60K and More — demo booking flow. Reference data and bookings are served
   by the Flask + SQLite backend (server.py) over a small JSON API; flight
   search results stay procedurally generated here. No real payment processing. */

(function () {
  "use strict";

  const STEP_ORDER = ["results", "passengers", "seats", "payment", "confirmation"];
  const NON_FLOW_SCREENS = ["search", "trips", "help"];

  const state = {
    savedTrips: [], // populated from GET /api/bookings during init and after each mutation
    tripType: "roundtrip",
    originCode: "",
    destCode: "",
    departDate: "",
    returnDate: "",
    adults: 1,
    children: 0,
    cabinClass: "economy",
    currentLeg: "outbound",
    legs: {}, // { outbound: {flight, fareKey}, return: {...} }
    filters: {},
    sort: "price",
    currentFlights: [],
    passengers: [],
    contact: { email: "", phone: "", specialAssistance: false },
    seatQueue: [],
    seatQueueIndex: 0,
    seatMaps: {},
    seatSelections: { outbound: {}, return: {} },
    seatFees: { outbound: {}, return: {} },
    bookingRef: "",
    currentScreen: "search",
  };

  const $ = (id) => document.getElementById(id);

  /* ===================== Screen routing ===================== */

  function showScreen(name) {
    document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
    $("screen-" + name).classList.add("active");
    window.scrollTo(0, 0);
    state.currentScreen = name;

    const stepperEl = $("stepper");
    if (NON_FLOW_SCREENS.includes(name)) {
      stepperEl.hidden = true;
    } else {
      stepperEl.hidden = false;
      updateStepperUI(name);
    }
    updateMobileBar(name);
    setActiveNav(name === "trips" ? "trips" : name === "help" ? "help" : "book");
  }

  function setActiveNav(navKey) {
    document.querySelectorAll(".nav-link").forEach((link) => {
      link.classList.toggle("active", link.dataset.nav === navKey);
    });
  }

  function updateStepperUI(name) {
    const idx = STEP_ORDER.indexOf(name);
    document.querySelectorAll(".step").forEach((el) => {
      const stepName = el.dataset.step;
      const stepIdx = STEP_ORDER.indexOf(stepName);
      el.classList.remove("done", "current");
      if (stepIdx < idx) el.classList.add("done");
      else if (stepIdx === idx) el.classList.add("current");
    });
  }

  function updateMobileBar(name) {
    const bar = $("mobileBar");
    if (!["passengers", "seats", "payment"].includes(name)) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    const label = $("mobileBarLabel");
    const price = $("mobileBarPrice");
    const btn = $("mobileBarBtn");
    const total = computeTotal();

    if (name === "passengers") {
      label.textContent = "Total";
      price.textContent = formatMoney(total);
      btn.textContent = "Continue";
      btn.onclick = () => $("passengersForm").requestSubmit();
    } else if (name === "seats") {
      label.textContent = "Total";
      price.textContent = formatMoney(total);
      const isLast = state.seatQueueIndex === state.seatQueue.length - 1;
      btn.textContent = isLast ? "Continue to payment" : "Next passenger";
      btn.onclick = () => $("seatNextBtn").click();
    } else if (name === "payment") {
      label.textContent = "Total due";
      price.textContent = formatMoney(total);
      btn.textContent = "Confirm & pay";
      btn.onclick = () => $("paymentForm").requestSubmit();
    }
  }

  document.querySelectorAll(".back-link").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const target = btn.dataset.back;
      if (target === "results") await renderResultsForCurrentLeg();
      showScreen(target);
    });
  });

  $("logoLink").addEventListener("click", (e) => {
    e.preventDefault();
    resetApp();
  });

  /* ===================== Top-level nav (Book Flights / My Trips / Help) ===================== */

  document.addEventListener("click", async (e) => {
    const navTarget = e.target.closest("[data-nav]");
    if (!navTarget) return;
    e.preventDefault();
    const key = navTarget.dataset.nav;
    const nav = $("mainNav");
    if (nav.classList.contains("open")) {
      nav.classList.remove("open");
      $("navToggle").setAttribute("aria-expanded", "false");
    }
    if (key === "trips") {
      await renderTripsScreen();
      showScreen("trips");
    } else if (key === "help") {
      showScreen("help");
    } else {
      resetApp();
    }
  });

  /* ===================== Header nav (mobile) ===================== */

  $("navToggle").addEventListener("click", () => {
    const nav = $("mainNav");
    const open = nav.classList.toggle("open");
    $("navToggle").setAttribute("aria-expanded", String(open));
  });

  /* ===================== Trip type ===================== */

  document.querySelectorAll(".trip-type-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".trip-type-btn").forEach((b) => {
        b.classList.remove("active");
        b.setAttribute("aria-selected", "false");
      });
      btn.classList.add("active");
      btn.setAttribute("aria-selected", "true");
      state.tripType = btn.dataset.trip;
      const returnField = $("returnDateField");
      if (state.tripType === "oneway") {
        returnField.style.display = "none";
        $("returnDate").required = false;
      } else {
        returnField.style.display = "";
        $("returnDate").required = true;
      }
    });
  });

  /* ===================== Autocomplete ===================== */

  function setupAutocomplete(inputId, listId, hiddenId) {
    const input = $(inputId);
    const list = $(listId);
    const hidden = $(hiddenId);

    function render(items) {
      if (!items.length) {
        list.hidden = true;
        list.innerHTML = "";
        return;
      }
      list.innerHTML = items
        .map(
          (a) => `
        <div class="autocomplete-item" data-code="${a.code}">
          <div>
            <div class="ac-city">${a.city}, ${a.country}</div>
            <div class="ac-name">${a.name}</div>
          </div>
          <div class="ac-code">${a.code}</div>
        </div>`
        )
        .join("");
      list.hidden = false;
    }

    input.addEventListener("focus", () => {
      const q = input.value.trim().toLowerCase();
      const items = q
        ? AIRPORTS.filter(
            (a) =>
              a.city.toLowerCase().includes(q) ||
              a.code.toLowerCase().includes(q) ||
              a.name.toLowerCase().includes(q)
          )
        : AIRPORTS;
      render(items.slice(0, 8));
    });

    input.addEventListener("input", () => {
      hidden.value = "";
      const q = input.value.trim().toLowerCase();
      const items = q
        ? AIRPORTS.filter(
            (a) =>
              a.city.toLowerCase().includes(q) ||
              a.code.toLowerCase().includes(q) ||
              a.name.toLowerCase().includes(q)
          )
        : AIRPORTS;
      render(items.slice(0, 8));
    });

    list.addEventListener("click", (e) => {
      const item = e.target.closest(".autocomplete-item");
      if (!item) return;
      const code = item.dataset.code;
      const airport = findAirport(code);
      input.value = `${airport.city} (${airport.code})`;
      hidden.value = code;
      list.hidden = true;
    });

    document.addEventListener("click", (e) => {
      if (!input.contains(e.target) && !list.contains(e.target)) {
        list.hidden = true;
      }
    });
  }

  setupAutocomplete("originInput", "originList", "originCode");
  setupAutocomplete("destInput", "destList", "destCode");

  $("swapBtn").addEventListener("click", () => {
    const oi = $("originInput"),
      di = $("destInput"),
      oc = $("originCode"),
      dc = $("destCode");
    [oi.value, di.value] = [di.value, oi.value];
    [oc.value, dc.value] = [dc.value, oc.value];
  });

  /* ===================== Passenger/class popover ===================== */

  const paxPopover = $("paxPopover");
  $("paxSummaryBtn").addEventListener("click", () => {
    const open = paxPopover.hidden;
    paxPopover.hidden = !open;
    $("paxSummaryBtn").setAttribute("aria-expanded", String(open));
  });
  $("paxDoneBtn").addEventListener("click", () => {
    paxPopover.hidden = true;
    $("paxSummaryBtn").setAttribute("aria-expanded", "false");
  });
  document.addEventListener("click", (e) => {
    if (!paxPopover.hidden && !e.target.closest(".passenger-field")) {
      paxPopover.hidden = true;
    }
  });

  function updatePaxSummaryText() {
    const a = state.adults,
      c = state.children;
    let text = `${a} Adult${a !== 1 ? "s" : ""}`;
    if (c > 0) text += `, ${c} Child${c !== 1 ? "ren" : ""}`;
    text += `, ${CABIN_LABELS[state.cabinClass]}`;
    $("paxSummaryText").textContent = text;
  }

  document.querySelectorAll(".step-btn[data-pax]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.pax;
      const dir = parseInt(btn.dataset.dir, 10);
      if (key === "adults") {
        state.adults = Math.max(1, Math.min(6, state.adults + dir));
        $("adultsCount").textContent = state.adults;
      } else {
        state.children = Math.max(0, Math.min(4, state.children + dir));
        $("childrenCount").textContent = state.children;
      }
      updatePaxSummaryText();
    });
  });

  $("cabinClass").addEventListener("change", (e) => {
    state.cabinClass = e.target.value;
    updatePaxSummaryText();
  });

  /* ===================== Date defaults ===================== */

  (function initDates() {
    const today = new Date();
    const iso = today.toISOString().slice(0, 10);
    $("departDate").min = iso;
    $("departDate").value = iso;
    const returnDefault = new Date(today.getTime() + 7 * 86400000).toISOString().slice(0, 10);
    $("returnDate").min = iso;
    $("returnDate").value = returnDefault;
  })();

  /* ===================== Demo autofill (search) ===================== */

  $("sampleSearchBtn").addEventListener("click", () => {
    const originAirport = findAirport("JFK");
    const destAirport = findAirport("LHR");
    $("originInput").value = `${originAirport.city} (${originAirport.code})`;
    $("originCode").value = originAirport.code;
    $("destInput").value = `${destAirport.city} (${destAirport.code})`;
    $("destCode").value = destAirport.code;

    if (state.tripType !== "roundtrip") {
      document.querySelector('.trip-type-btn[data-trip="roundtrip"]').click();
    }

    const today = new Date();
    const depart = new Date(today.getTime() + 14 * 86400000);
    const ret = new Date(today.getTime() + 21 * 86400000);
    $("departDate").value = depart.toISOString().slice(0, 10);
    $("returnDate").min = $("departDate").value;
    $("returnDate").value = ret.toISOString().slice(0, 10);
  });

  $("departDate").addEventListener("change", (e) => {
    $("returnDate").min = e.target.value;
    if ($("returnDate").value < e.target.value) $("returnDate").value = e.target.value;
  });

  /* ===================== Search submit ===================== */

  $("searchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const originCode = $("originCode").value;
    const destCode = $("destCode").value;
    const departDate = $("departDate").value;
    const returnDate = $("returnDate").value;
    const errEl = $("searchError");

    if (!originCode || !destCode) {
      return showError(errEl, "Please choose both an origin and destination from the list.");
    }
    if (originCode === destCode) {
      return showError(errEl, "Origin and destination must be different.");
    }
    if (!departDate) {
      return showError(errEl, "Please choose a departure date.");
    }
    if (state.tripType === "roundtrip" && !returnDate) {
      return showError(errEl, "Please choose a return date, or switch to one way.");
    }
    errEl.hidden = true;

    state.originCode = originCode;
    state.destCode = destCode;
    state.departDate = departDate;
    state.returnDate = returnDate;
    state.legs = {};
    state.currentLeg = "outbound";

    const searchBtn = document.querySelector(".btn-search");
    searchBtn.disabled = true;
    try {
      await renderResultsForCurrentLeg();
      showScreen("results");
    } catch (err) {
      showError(errEl, "Couldn't reach the server to search flights. Make sure the Flask backend (server.py) is running, then try again.");
    } finally {
      searchBtn.disabled = false;
    }
  });

  function showError(el, msg) {
    el.textContent = msg;
    el.hidden = false;
  }

  /* ===================== Results screen ===================== */

  function legRoute(legKey) {
    return legKey === "outbound"
      ? { from: state.originCode, to: state.destCode, date: state.departDate }
      : { from: state.destCode, to: state.originCode, date: state.returnDate };
  }

  async function renderResultsForCurrentLeg() {
    const { from, to, date } = legRoute(state.currentLeg);
    state.currentFlights = await generateFlights(from, to, date, state.cabinClass);

    const prices = state.currentFlights.map((f) => f.fares.basic.price);
    const maxPrice = Math.ceil(Math.max(...prices) / 50) * 50 + 50;

    const aircraftFamilies = [...new Set(state.currentFlights.map((f) => f.aircraft.family))];
    const presentAirlines = AIRLINES.filter((a) => state.currentFlights.some((f) => f.airline.code === a.code));

    state.filters = {
      stops: new Set([0, 1, 2]),
      airlines: new Set(presentAirlines.map((a) => a.code)),
      aircraft: new Set(aircraftFamilies),
      maxPrice,
      departRange: [0, 24],
    };
    state.sort = "price";

    // Reset filter UI controls
    document.querySelectorAll(".filter-stops").forEach((cb) => (cb.checked = true));
    $("priceRange").max = maxPrice;
    $("priceRange").value = maxPrice;
    $("maxPriceLabel").textContent = formatMoney(maxPrice);
    $("sortSelect").value = "price";
    document.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
    document.querySelector('.chip[data-range="0-24"]').classList.add("active");

    $("airlineFilters").innerHTML = presentAirlines
      .map(
        (a) => `
      <label class="checkbox-row">
        <input type="checkbox" class="filter-airline" value="${a.code}" checked />
        <span class="airline-dot" style="background:${a.color}"></span> ${a.name}
      </label>`
      )
      .join("");
    document.querySelectorAll(".filter-airline").forEach((cb) => {
      cb.addEventListener("change", () => {
        cb.checked ? state.filters.airlines.add(cb.value) : state.filters.airlines.delete(cb.value);
        renderFlightList();
      });
    });

    $("aircraftFilters").innerHTML = aircraftFamilies
      .map(
        (fam) => `
      <label class="checkbox-row">
        <input type="checkbox" class="filter-aircraft" value="${fam}" checked /> ${fam}
      </label>`
      )
      .join("");
    document.querySelectorAll(".filter-aircraft").forEach((cb) => {
      cb.addEventListener("change", () => {
        cb.checked ? state.filters.aircraft.add(cb.value) : state.filters.aircraft.delete(cb.value);
        renderFlightList();
      });
    });

    renderWeatherCard(to, date);

    const fromAirport = findAirport(from),
      toAirport = findAirport(to);
    const legLabel = state.tripType === "roundtrip" ? (state.currentLeg === "outbound" ? "outbound" : "return") : null;
    $("resultsHeading").textContent = legLabel
      ? `Select your ${legLabel} flight`
      : "Select your flight";

    const paxText = `${state.adults} adult${state.adults !== 1 ? "s" : ""}${
      state.children ? `, ${state.children} child${state.children !== 1 ? "ren" : ""}` : ""
    }`;
    $("routeSummary").innerHTML = `
      <span><strong>${fromAirport.city} (${fromAirport.code})</strong> → <strong>${toAirport.city} (${toAirport.code})</strong></span>
      <span class="rs-sep">•</span>
      <span>${formatDateLong(date)}</span>
      <span class="rs-sep">•</span>
      <span>${paxText}</span>
      <span class="rs-sep">•</span>
      <span>${CABIN_LABELS[state.cabinClass]}</span>
    `;

    renderFlightList();
  }

  function daysUntil(dateStr) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const target = new Date(dateStr + "T00:00:00");
    return Math.round((target - today) / 86400000);
  }

  function renderWeatherCard(airportCode, dateStr) {
    const weather = getWeatherForAirport(airportCode, dateStr, daysUntil(dateStr));
    const el = $("weatherCard");
    if (!weather) {
      el.hidden = true;
      return;
    }
    const heading =
      state.tripType === "roundtrip" && state.currentLeg === "return" ? "Weather back home" : "Weather at your destination";
    el.hidden = false;
    el.innerHTML = `
      <div class="weather-icon">${weather.icon}</div>
      <div class="weather-info">
        <div class="weather-label">${heading} · ${weather.airport.city} (${weather.airport.code})</div>
        <div class="weather-temp">${weather.highF}°F / ${weather.highC}°C <span style="font-weight:600;color:var(--color-muted);font-size:0.85rem">low ${weather.lowF}°F / ${weather.lowC}°C</span></div>
        <div class="weather-condition">${weather.condition} on ${formatDateLong(dateStr)}</div>
      </div>
      <span class="weather-badge ${weather.isForecast ? "forecast" : "outlook"}">${weather.isForecast ? "Forecast" : "Seasonal outlook"}</span>
    `;
  }

  function renderFlightList() {
    const f = state.filters;
    let flights = state.currentFlights.filter((fl) => {
      if (!f.stops.has(Math.min(fl.stops, 2))) return false;
      if (!f.airlines.has(fl.airline.code)) return false;
      if (!f.aircraft.has(fl.aircraft.family)) return false;
      if (fl.fares.basic.price > f.maxPrice) return false;
      const depHour = fl.departMinutes / 60;
      if (depHour < f.departRange[0] || depHour >= f.departRange[1]) return false;
      return true;
    });

    flights.sort((a, b) => {
      if (state.sort === "price") return a.fares.basic.price - b.fares.basic.price;
      if (state.sort === "duration") return a.duration - b.duration;
      return a.departMinutes - b.departMinutes;
    });

    $("emptyState").hidden = flights.length > 0;
    $("flightList").innerHTML = flights.map(renderFlightCard).join("");

    document.querySelectorAll(".flight-card-main").forEach((el) => {
      el.addEventListener("click", () => {
        const card = el.closest(".flight-card");
        const wasExpanded = card.classList.contains("expanded");
        document.querySelectorAll(".flight-card").forEach((c) => c.classList.remove("expanded"));
        if (!wasExpanded) card.classList.add("expanded");
      });
    });

    document.querySelectorAll(".fare-select-btn").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          await selectFare(btn.dataset.flightId, btn.dataset.fareKey);
        } catch (err) {
          alert("Couldn't reach the server to load the return flight. Make sure the Flask backend (server.py) is running, then try again.");
        }
      });
    });
  }

  function renderFlightCard(flight) {
    const a = flight.airline;
    const stopLabel =
      flight.stops === 0 ? "Nonstop" : `${flight.stops} stop${flight.stops > 1 ? "s" : ""}`;
    const amenityIcons = [
      flight.amenities.wifi ? "📶" : "",
      flight.amenities.meal ? "🍽️" : "",
      flight.amenities.power ? "🔌" : "",
      flight.amenities.entertainment ? "🎬" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const fareRows = ["basic", "standard", "flex"]
      .map((key) => {
        const fare = flight.fares[key];
        return `
        <div class="fare-option">
          <div class="fare-option-title">${fare.label}</div>
          <div class="fare-option-price">${formatMoney(fare.price)}</div>
          <div class="fare-feature ${fare.carryOn ? "" : "no"}">${fare.carryOn ? "✓" : "✕"} Carry-on bag</div>
          <div class="fare-feature ${fare.checkedBag ? "" : "no"}">${fare.checkedBag ? "✓ " + fare.checkedBag + " checked bag" + (fare.checkedBag > 1 ? "s" : "") : "✕ No checked bag"}</div>
          <div class="fare-feature ${fare.seatSelection ? "" : "no"}">${fare.seatSelection ? "✓" : "✕"} Free seat selection</div>
          <div class="fare-feature ${fare.changes ? "" : "no"}">${fare.changes ? "✓" : "✕"} Changes allowed</div>
          <div class="fare-feature ${fare.refundable ? "" : "no"}">${fare.refundable ? "✓" : "✕"} Refundable</div>
          <button type="button" class="btn btn-primary fare-select-btn" data-flight-id="${flight.id}" data-fare-key="${key}">Choose ${fare.label}</button>
        </div>`;
      })
      .join("");

    return `
    <div class="flight-card" data-flight-id="${flight.id}">
      <div class="flight-card-main">
        ${airlineBadgeHTML(a)}
        <div class="flight-info">
          <div class="flight-airline-name">${a.name} · ${flight.flightNumber}</div>
          <div class="flight-times">
            <span>${formatTime(flight.departMinutes)}</span>
            <span class="flight-route-line">
              ${flight.stops > 0 ? `<span class="flight-stop-label">${stopLabel}</span>` : ""}
              <span class="flight-route-dot"></span>
              <span class="flight-route-dot"></span>
            </span>
            <span>${formatTime(flight.arriveMinutes)}${flight.nextDay ? " <small>+1</small>" : ""}</span>
          </div>
          <div class="flight-meta">
            <span>${formatDuration(flight.duration)}</span>
            <span>·</span>
            <span>${stopLabel}</span>
            ${flight.stopAirports.length ? `<span>· via ${flight.stopAirports.join(", ")}</span>` : ""}
            <span>·</span>
            <span>${AIRCRAFT_GLYPH}${flight.aircraft.model}</span>
          </div>
          <div class="amenity-icons">${amenityIcons}</div>
        </div>
        <div class="flight-price-block">
          <div class="flight-price">${formatMoney(flight.fares.basic.price)}</div>
          <div class="flight-price-sub">per person, from</div>
          ${flight.seatsLeft <= 4 ? `<div class="seats-left-tag">Only ${flight.seatsLeft} left</div>` : ""}
          <div class="expand-chevron">▾</div>
        </div>
      </div>
      <div class="fare-options">${fareRows}</div>
    </div>`;
  }

  document.querySelectorAll(".filter-stops").forEach((cb) => {
    cb.addEventListener("change", () => {
      cb.checked ? state.filters.stops.add(Number(cb.value)) : state.filters.stops.delete(Number(cb.value));
      renderFlightList();
    });
  });

  $("priceRange").addEventListener("input", (e) => {
    state.filters.maxPrice = Number(e.target.value);
    $("maxPriceLabel").textContent = formatMoney(state.filters.maxPrice);
    renderFlightList();
  });

  $("sortSelect").addEventListener("change", (e) => {
    state.sort = e.target.value;
    renderFlightList();
  });

  document.querySelectorAll("#departTimeChips .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("#departTimeChips .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      const [lo, hi] = chip.dataset.range.split("-").map(Number);
      state.filters.departRange = [lo, hi];
      renderFlightList();
    });
  });

  $("openFilters").addEventListener("click", () => {
    $("filtersPanel").classList.add("open");
    $("filtersBackdrop").hidden = false;
  });
  function closeFiltersPanel() {
    $("filtersPanel").classList.remove("open");
    $("filtersBackdrop").hidden = true;
  }
  $("closeFilters").addEventListener("click", closeFiltersPanel);
  $("filtersBackdrop").addEventListener("click", closeFiltersPanel);

  async function selectFare(flightId, fareKey) {
    const flight = state.currentFlights.find((f) => f.id === flightId);
    state.legs[state.currentLeg] = { flight, fareKey };

    if (state.tripType === "roundtrip" && state.currentLeg === "outbound") {
      state.currentLeg = "return";
      await renderResultsForCurrentLeg();
      window.scrollTo(0, 0);
      return;
    }

    buildPassengerCards();
    showScreen("passengers");
  }

  /* ===================== Passengers screen ===================== */

  const DEMO_PASSENGER_POOL = [
    { first: "Jordan", last: "Reyes" },
    { first: "Avery", last: "Chen" },
    { first: "Morgan", last: "Patel" },
    { first: "Riley", last: "Kowalski" },
    { first: "Sam", last: "Okafor" },
    { first: "Casey", last: "Nakamura" },
  ];

  /** Sample date of birth for demo purposes: children read as ~8 years old,
   * adults spread across a plausible range so multiple passengers don't share a birthday. */
  function demoDob(type, index) {
    const today = new Date();
    const age = type === "Child" ? 8 : 32 + index;
    return new Date(today.getFullYear() - age, today.getMonth(), 10).toISOString().slice(0, 10);
  }

  function buildPassengerCards() {
    const total = state.adults + state.children;
    if (state.passengers.length !== total) {
      state.passengers = [];
      for (let i = 0; i < total; i++) {
        const type = i < state.adults ? "Adult" : "Child";
        const demo = DEMO_PASSENGER_POOL[i % DEMO_PASSENGER_POOL.length];
        state.passengers.push({ type, firstName: demo.first, lastName: demo.last, dob: demoDob(type, i), gender: "" });
      }
    }

    $("passengerCards").innerHTML = state.passengers
      .map(
        (p, i) => `
      <div class="card">
        <div class="passenger-card-title">Passenger ${i + 1} <span class="pax-type-badge">${p.type}</span></div>
        <div class="field-row">
          <div class="field">
            <label for="pax-${i}-first">First name</label>
            <input type="text" id="pax-${i}-first" value="${p.firstName}" required />
          </div>
          <div class="field">
            <label for="pax-${i}-last">Last name</label>
            <input type="text" id="pax-${i}-last" value="${p.lastName}" required />
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="pax-${i}-dob">Date of birth</label>
            <input type="date" id="pax-${i}-dob" value="${p.dob}" required />
          </div>
          <div class="field">
            <label for="pax-${i}-gender">Gender (optional)</label>
            <select id="pax-${i}-gender">
              <option value="" ${p.gender === "" ? "selected" : ""}>Prefer not to say</option>
              <option value="F" ${p.gender === "F" ? "selected" : ""}>Female</option>
              <option value="M" ${p.gender === "M" ? "selected" : ""}>Male</option>
              <option value="X" ${p.gender === "X" ? "selected" : ""}>Other</option>
            </select>
          </div>
        </div>
      </div>`
      )
      .join("");

    $("contactEmail").value = "demo.traveler@example.com";
    $("contactPhone").value = "(555) 123-4567";

    renderTripSummary("passengersSummary");
  }

  $("passengersForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const errEl = $("passengersError");
    let valid = true;

    state.passengers.forEach((p, i) => {
      p.firstName = $(`pax-${i}-first`).value.trim();
      p.lastName = $(`pax-${i}-last`).value.trim();
      p.dob = $(`pax-${i}-dob`).value;
      p.gender = $(`pax-${i}-gender`).value;
      if (!p.firstName || !p.lastName || !p.dob) valid = false;
    });

    const email = $("contactEmail").value.trim();
    const phone = $("contactPhone").value.trim();
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

    if (!valid) {
      return showError(errEl, "Please complete all required passenger fields.");
    }
    if (!emailOk) {
      return showError(errEl, "Please enter a valid email address.");
    }
    if (!phone) {
      return showError(errEl, "Please enter a phone number.");
    }
    errEl.hidden = true;

    state.contact.email = email;
    state.contact.phone = phone;
    state.contact.specialAssistance = $("specialAssistance").checked;

    buildSeatQueue();
    showScreen("seats");
  });

  /* ===================== Seats screen ===================== */

  function buildSeatMap(flight) {
    const rng = seededRandom(hashString(flight.id) + 3);
    const occupied = new Set();
    for (let row = 1; row <= 24; row++) {
      for (const col of ["A", "B", "C", "D", "E", "F"]) {
        if (rng() < 0.24) occupied.add(`${row}${col}`);
      }
    }
    return { occupied, extraRows: [1, 12] };
  }

  function buildSeatQueue() {
    const legKeys = state.tripType === "roundtrip" ? ["outbound", "return"] : ["outbound"];
    state.seatQueue = [];
    state.seatMaps = {};
    state.seatSelections = {};
    state.seatFees = {};
    legKeys.forEach((legKey) => {
      state.seatMaps[legKey] = buildSeatMap(state.legs[legKey].flight);
      state.seatSelections[legKey] = {};
      state.seatFees[legKey] = {};
      state.passengers.forEach((_, paxIndex) => {
        state.seatQueue.push({ legKey, paxIndex });
      });
    });
    state.seatQueueIndex = 0;
    renderSeatScreen();
  }

  function renderSeatScreen() {
    const item = state.seatQueue[state.seatQueueIndex];
    const passenger = state.passengers[item.paxIndex];
    const leg = state.legs[item.legKey];
    const legName =
      state.tripType === "roundtrip" ? (item.legKey === "return" ? "Return" : "Outbound") : "Flight";

    $("seatTarget").textContent = `Seat ${state.seatQueueIndex + 1} of ${state.seatQueue.length} — ${passenger.firstName || "Passenger " + (item.paxIndex + 1)} ${passenger.lastName || ""} (${passenger.type}) · ${legName}: ${leg.flight.origin} → ${leg.flight.destination}`;

    renderSeatMapGrid();
    $("seatPrevBtn").disabled = state.seatQueueIndex === 0;
    $("seatNextBtn").textContent =
      state.seatQueueIndex === state.seatQueue.length - 1 ? "Continue to payment" : "Next passenger";
    $("seatsError").hidden = true;
    renderTripSummary("seatsSummary");
    updateMobileBar("seats");
  }

  function renderSeatMapGrid() {
    const item = state.seatQueue[state.seatQueueIndex];
    const map = state.seatMaps[item.legKey];
    const mySelection = state.seatSelections[item.legKey][item.paxIndex];
    const takenByOthers = new Set(
      Object.entries(state.seatSelections[item.legKey])
        .filter(([idx]) => Number(idx) !== item.paxIndex)
        .map(([, seat]) => seat)
    );

    let html = "";
    for (let row = 1; row <= 24; row++) {
      html += `<div class="seat-row"><span class="seat-row-num">${row}</span>`;
      ["A", "B", "C", "D", "E", "F"].forEach((col, ci) => {
        const label = `${row}${col}`;
        const isOccupied = map.occupied.has(label) || takenByOthers.has(label);
        const isSelected = mySelection === label;
        const isExtra = map.extraRows.includes(row);
        const classes = ["seat-btn"];
        if (isExtra && !isOccupied) classes.push("extra");
        if (isOccupied) classes.push("occupied");
        if (isSelected) classes.push("selected");
        if (ci === 2) classes.push("aisle-gap");
        html += `<button type="button" class="${classes.join(" ")}" data-seat="${label}" ${isOccupied ? "disabled" : ""} aria-label="Seat ${label}${isSelected ? ", selected" : ""}">${col}</button>`;
      });
      html += `</div>`;
    }
    $("seatMap").innerHTML = html;

    document.querySelectorAll(".seat-btn:not(.occupied)").forEach((btn) => {
      btn.addEventListener("click", () => {
        const seatLabel = btn.dataset.seat;
        const row = parseInt(seatLabel, 10);
        state.seatSelections[item.legKey][item.paxIndex] = seatLabel;
        const isExtra = map.extraRows.includes(row);
        state.seatFees[item.legKey][item.paxIndex] = isExtra && state.legs[item.legKey].fareKey === "basic" ? 35 : 0;
        renderSeatMapGrid();
        renderTripSummary("seatsSummary");
        updateMobileBar("seats");
      });
    });
  }

  $("seatPrevBtn").addEventListener("click", () => {
    if (state.seatQueueIndex > 0) {
      state.seatQueueIndex--;
      renderSeatScreen();
    }
  });

  $("seatNextBtn").addEventListener("click", () => {
    const item = state.seatQueue[state.seatQueueIndex];
    if (!state.seatSelections[item.legKey][item.paxIndex]) {
      $("seatsError").hidden = false;
      $("seatsError").textContent = "Please select a seat to continue.";
      return;
    }
    if (state.seatQueueIndex === state.seatQueue.length - 1) {
      renderPaymentSummary();
      showScreen("payment");
    } else {
      state.seatQueueIndex++;
      renderSeatScreen();
    }
  });

  /* ===================== Pricing helpers ===================== */

  function computeTotal() {
    let subtotal = 0;
    let seatFeesTotal = 0;
    const legKeys = Object.keys(state.legs);
    legKeys.forEach((legKey) => {
      const fare = state.legs[legKey].flight.fares[state.legs[legKey].fareKey];
      subtotal += fare.price * state.adults + fare.price * 0.75 * state.children;
      if (state.seatFees[legKey]) {
        seatFeesTotal += Object.values(state.seatFees[legKey]).reduce((a, b) => a + b, 0);
      }
    });
    const taxesAndFees = subtotal * 0.11 + 25;
    return subtotal + seatFeesTotal + taxesAndFees;
  }

  function computeBreakdown() {
    const legKeys = Object.keys(state.legs);
    let subtotal = 0;
    const legLines = legKeys.map((legKey) => {
      const legData = state.legs[legKey];
      const fare = legData.flight.fares[legData.fareKey];
      const linePrice = fare.price * state.adults + fare.price * 0.75 * state.children;
      subtotal += linePrice;
      return { legKey, legData, fare, linePrice };
    });
    let seatFeesTotal = 0;
    legKeys.forEach((legKey) => {
      if (state.seatFees[legKey]) seatFeesTotal += Object.values(state.seatFees[legKey]).reduce((a, b) => a + b, 0);
    });
    const taxesAndFees = subtotal * 0.11 + 25;
    const total = subtotal + seatFeesTotal + taxesAndFees;
    return { legLines, subtotal, seatFeesTotal, taxesAndFees, total };
  }

  function renderTripSummary(containerId) {
    const { legLines, seatFeesTotal, taxesAndFees, total } = computeBreakdown();
    const legNames = { outbound: "Outbound", return: "Return" };
    let html = "<h3>Trip summary</h3>";
    legLines.forEach(({ legKey, legData, fare, linePrice }) => {
      const f = legData.flight;
      html += `
        <div class="summary-flight-block">
          <div class="summary-flight-route">${state.tripType === "roundtrip" ? legNames[legKey] + ": " : ""}${f.origin} → ${f.destination}</div>
          <div class="summary-flight-meta">${airlineBadgeHTML(f.airline, "sm")}${f.airline.name} ${f.flightNumber} · ${formatTime(f.departMinutes)}</div>
          <div class="summary-flight-meta">${fare.label} fare · ${AIRCRAFT_GLYPH}${f.aircraft.model}</div>
          <div class="summary-line"><span>${state.adults + state.children} passenger(s)</span><span>${formatMoney(linePrice)}</span></div>
        </div>`;
    });
    if (seatFeesTotal > 0) {
      html += `<div class="summary-line"><span>Seat fees</span><span>${formatMoney(seatFeesTotal)}</span></div>`;
    }
    html += `<div class="summary-line"><span>Taxes &amp; fees</span><span>${formatMoney(taxesAndFees)}</span></div>`;
    html += `<div class="summary-line total"><span>Total</span><span>${formatMoney(total)}</span></div>`;
    $(containerId).innerHTML = html;
  }

  /* ===================== Payment screen ===================== */

  function renderPaymentSummary() {
    renderTripSummary("paymentSummary");
    updateMobileBar("payment");
    prefillDemoPayment();
  }

  /** Pre-populates the payment form with sample data (well-known Stripe test
   * card) so the screen is demo/recording-ready without any manual typing. */
  function prefillDemoPayment() {
    const firstPassenger = state.passengers[0];
    $("cardName").value =
      firstPassenger && firstPassenger.firstName ? `${firstPassenger.firstName} ${firstPassenger.lastName}` : "Jordan Reyes";

    const numberInput = $("cardNumber");
    numberInput.value = "4242424242424242";
    numberInput.dispatchEvent(new Event("input", { bubbles: true }));

    const expiryInput = $("cardExpiry");
    const future = new Date();
    future.setFullYear(future.getFullYear() + 3);
    expiryInput.value = `${String(future.getMonth() + 1).padStart(2, "0")}${String(future.getFullYear()).slice(-2)}`;
    expiryInput.dispatchEvent(new Event("input", { bubbles: true }));

    const cvvInput = $("cardCvv");
    cvvInput.value = "123";
    cvvInput.dispatchEvent(new Event("input", { bubbles: true }));

    $("billingZip").value = "10001";
  }

  $("summaryToggleMobile").addEventListener("click", () => {
    const summary = $("paymentSummary");
    const showing = summary.style.display !== "none";
    summary.style.display = showing ? "none" : "block";
    $("summaryToggleMobile").textContent = showing ? "View order summary" : "Hide order summary";
  });
  // Initial state for mobile summary (collapsed under 900px handled purely visually via toggle text)
  $("summaryToggleMobile").hidden = false;

  $("cardNumber").addEventListener("input", (e) => {
    let digits = e.target.value.replace(/\D/g, "").slice(0, 19);
    e.target.value = digits.replace(/(.{4})/g, "$1 ").trim();
    let brand = "";
    if (/^4/.test(digits)) brand = "Visa";
    else if (/^(5[1-5]|2[2-7])/.test(digits)) brand = "Mastercard";
    else if (/^3[47]/.test(digits)) brand = "Amex";
    else if (/^6(?:011|5)/.test(digits)) brand = "Discover";
    $("cardBrand").textContent = brand;
  });

  $("cardExpiry").addEventListener("input", (e) => {
    let digits = e.target.value.replace(/\D/g, "").slice(0, 4);
    if (digits.length >= 3) digits = digits.slice(0, 2) + "/" + digits.slice(2);
    e.target.value = digits;
  });

  $("cardCvv").addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/\D/g, "").slice(0, 4);
  });

  function luhnValid(digits) {
    let sum = 0,
      alt = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let n = parseInt(digits[i], 10);
      if (alt) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
      alt = !alt;
    }
    return sum % 10 === 0;
  }

  $("paymentForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("paymentError");
    const name = $("cardName").value.trim();
    const digits = $("cardNumber").value.replace(/\D/g, "");
    const expiry = $("cardExpiry").value;
    const cvv = $("cardCvv").value;
    const zip = $("billingZip").value.trim();

    if (!name) return showError(errEl, "Please enter the name on the card.");
    if (digits.length < 13 || digits.length > 19 || !luhnValid(digits)) {
      return showError(errEl, "Please enter a valid card number.");
    }
    const match = /^(\d{2})\/(\d{2})$/.exec(expiry);
    if (!match) return showError(errEl, "Please enter expiry as MM/YY.");
    const month = parseInt(match[1], 10);
    const year = 2000 + parseInt(match[2], 10);
    if (month < 1 || month > 12) return showError(errEl, "Please enter a valid expiry month.");
    const now = new Date();
    const expiryDate = new Date(year, month, 0);
    if (expiryDate < new Date(now.getFullYear(), now.getMonth(), 1)) {
      return showError(errEl, "This card has expired.");
    }
    if (cvv.length < 3) return showError(errEl, "Please enter a valid CVV.");
    if (!zip) return showError(errEl, "Please enter a billing ZIP / postal code.");
    errEl.hidden = true;

    // Includes Date.now()/Math.random() so two bookings never collide on the
    // same reference just because the demo autofill reuses the same card,
    // email, and date (confirmed happening in practice on the live deploy).
    state.bookingRef = generateBookingReference(hashString(digits.slice(-4) + state.contact.email + state.departDate + Date.now() + Math.random()));

    const payBtn = $("payBtn");
    payBtn.disabled = true;
    payBtn.textContent = "Saving booking…";
    try {
      await saveTripRecord();
      renderConfirmation();
      showScreen("confirmation");
    } catch (err) {
      showError(errEl, "Couldn't save your booking to the server. Make sure the Flask app (server.py) is running, then try again.");
    } finally {
      payBtn.disabled = false;
      payBtn.textContent = "Confirm & pay";
    }
  });

  /** Persists the just-completed booking to the SQLite-backed API so it shows
   * up under My Trips — stored on the server, not just this browser. */
  async function saveTripRecord() {
    const { legLines, total } = computeBreakdown();
    const record = {
      ref: state.bookingRef,
      tripType: state.tripType,
      bookedAt: new Date().toISOString(),
      legs: legLines.map(({ legKey, legData, fare }) => {
        const f = legData.flight;
        const legDate = legKey === "return" ? state.returnDate : state.departDate;
        return {
          legKey,
          origin: f.origin,
          destination: f.destination,
          date: legDate,
          airline: f.airline.name,
          airlineCode: f.airline.code,
          airlineColor: f.airline.color,
          flightNumber: f.flightNumber,
          aircraft: f.aircraft.model,
          departMinutes: f.departMinutes,
          arriveMinutes: f.arriveMinutes,
          nextDay: f.nextDay,
          duration: f.duration,
          stops: f.stops,
          fareLabel: fare.label,
          seats: state.passengers.map((p, i) => ({
            name: `${p.firstName} ${p.lastName}`,
            seat: (state.seatSelections[legKey] && state.seatSelections[legKey][i]) || "—",
          })),
        };
      }),
      passengers: state.passengers.map((p) => ({ name: `${p.firstName} ${p.lastName}`, type: p.type })),
      contactEmail: state.contact.email,
      contactPhone: state.contact.phone,
      total,
    };
    const res = await fetch("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(record),
    });
    if (!res.ok) throw new Error("Failed to save booking.");
  }

  /* ===================== My Trips screen ===================== */

  async function fetchSavedTrips() {
    const res = await fetch("/api/bookings");
    if (!res.ok) throw new Error("Failed to load bookings.");
    return res.json();
  }

  async function renderTripsScreen() {
    const listEl = $("tripsList");
    const emptyEl = $("tripsEmptyState");

    try {
      state.savedTrips = await fetchSavedTrips();
    } catch {
      listEl.innerHTML = "";
      emptyEl.hidden = true;
      listEl.innerHTML = `<p class="field-error">Couldn't reach the server to load My Trips. Make sure the Flask app (server.py) is running.</p>`;
      return;
    }

    if (!state.savedTrips.length) {
      listEl.innerHTML = "";
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    listEl.innerHTML = state.savedTrips
      .map((trip) => {
        const firstLegDate = new Date(trip.legs[0].date + "T00:00:00");
        const isUpcoming = firstLegDate >= today;
        const routeSummary = trip.legs.map((l) => `${l.origin} → ${l.destination}`).join("  ·  ");
        const dateSummary =
          trip.legs.length > 1
            ? `${formatDateLong(trip.legs[0].date)} – ${formatDateLong(trip.legs[1].date)}`
            : formatDateLong(trip.legs[0].date);

        const legDetails = trip.legs
          .map(
            (l) => `
          <div class="summary-flight-block">
            <div class="summary-flight-route">${l.origin} → ${l.destination}</div>
            <div class="summary-flight-meta">${airlineBadgeHTML({ code: l.airlineCode || "??", color: l.airlineColor || "#767c92" }, "sm")}${l.airline} ${l.flightNumber} · ${AIRCRAFT_GLYPH}${l.aircraft}</div>
            <div class="summary-flight-meta">${formatDateLong(l.date)} · Depart ${formatTime(l.departMinutes)} → Arrive ${formatTime(l.arriveMinutes)}${l.nextDay ? " (+1 day)" : ""}</div>
            <div class="summary-flight-meta">${formatDuration(l.duration)} · ${l.stops === 0 ? "Nonstop" : l.stops + " stop(s)"} · ${l.fareLabel} fare</div>
            <div class="summary-flight-meta"><strong>Seats:</strong> ${l.seats.map((s) => `${s.name}: ${s.seat}`).join(", ")}</div>
          </div>`
          )
          .join("");

        return `
        <div class="card trip-card">
          <div class="trip-card-header">
            <div>
              <div class="trip-card-route">${routeSummary}</div>
              <div class="trip-card-meta">${dateSummary} · ${trip.passengers.length} passenger(s) · Ref ${trip.ref}</div>
            </div>
            <div class="trip-card-right">
              <span class="weather-badge ${isUpcoming ? "forecast" : "outlook"}">${isUpcoming ? "Upcoming" : "Completed"}</span>
              <span class="trip-card-price">${formatMoney(trip.total)}</span>
              <span class="expand-chevron">▾</span>
            </div>
          </div>
          <div class="trip-card-details">
            ${legDetails}
            <p><strong>Contact:</strong> ${trip.contactEmail}</p>
            <button type="button" class="btn btn-outline btn-cancel-trip" data-trip-ref="${trip.ref}">Cancel booking</button>
          </div>
        </div>`;
      })
      .join("");

    listEl.querySelectorAll(".trip-card-header").forEach((header) => {
      header.addEventListener("click", () => {
        header.closest(".trip-card").classList.toggle("expanded");
      });
    });

    listEl.querySelectorAll(".btn-cancel-trip").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        btn.textContent = "Cancelling…";
        try {
          const res = await fetch(`/api/bookings/${encodeURIComponent(btn.dataset.tripRef)}`, { method: "DELETE" });
          if (!res.ok) throw new Error("Failed to cancel booking.");
        } catch {
          btn.disabled = false;
          btn.textContent = "Cancel booking";
          return;
        }
        renderTripsScreen();
      });
    });
  }

  /* ===================== Confirmation screen ===================== */

  function renderConfirmation() {
    $("bookingRef").textContent = state.bookingRef;
    const { legLines, total } = computeBreakdown();
    const legNames = { outbound: "Outbound", return: "Return" };

    let html = "";
    legLines.forEach(({ legKey, legData, fare }) => {
      const f = legData.flight;
      const fromA = findAirport(f.origin),
        toA = findAirport(f.destination);
      const legDate = legKey === "return" ? state.returnDate : state.departDate;
      const weather = getWeatherForAirport(f.destination, legDate, daysUntil(legDate));
      html += `
        <div class="card">
          <h3>${state.tripType === "roundtrip" ? legNames[legKey] + " — " : ""}${fromA.city} (${f.origin}) → ${toA.city} (${f.destination})</h3>
          <p>${airlineBadgeHTML(f.airline, "sm")}${f.airline.name} ${f.flightNumber} · ${fare.label} fare · ${AIRCRAFT_GLYPH}${f.aircraft.model}</p>
          <p>${formatDateLong(legDate)} · Depart ${formatTime(f.departMinutes)} → Arrive ${formatTime(f.arriveMinutes)}${f.nextDay ? " (+1 day)" : ""}</p>
          <p>${formatDuration(f.duration)} · ${f.stops === 0 ? "Nonstop" : f.stops + " stop(s)"}</p>
          <p><strong>Seats:</strong> ${state.passengers
            .map((p, i) => `${p.firstName} ${p.lastName}: ${state.seatSelections[legKey][i] || "—"}`)
            .join(", ")}</p>
          ${
            weather
              ? `<p>${weather.icon} <strong>Arrival weather:</strong> ${weather.highF}°F / ${weather.highC}°C, ${weather.condition} (${weather.isForecast ? "forecast" : "seasonal outlook"})</p>`
              : ""
          }
        </div>`;
    });

    html += `
      <div class="card">
        <h3>Passengers</h3>
        <p>${state.passengers.map((p) => `${p.firstName} ${p.lastName} (${p.type})`).join(" · ")}</p>
        <p><strong>Contact:</strong> ${state.contact.email} · ${state.contact.phone}</p>
      </div>
      <div class="card">
        <h3>Total paid</h3>
        <p style="font-size:1.4rem;font-weight:800;color:var(--color-ink)">${formatMoney(total)}</p>
      </div>`;

    $("confirmationDetails").innerHTML = html;
  }

  $("printBtn").addEventListener("click", () => window.print());

  $("downloadIcsBtn").addEventListener("click", () => {
    const legKeys = Object.keys(state.legs);
    let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//60K and More//Booking//EN\r\n";
    legKeys.forEach((legKey) => {
      const f = state.legs[legKey].flight;
      const dateStr = (legKey === "return" ? state.returnDate : state.departDate).replace(/-/g, "");
      const startH = String(Math.floor(f.departMinutes / 60)).padStart(2, "0");
      const startM = String(f.departMinutes % 60).padStart(2, "0");
      const endMinutesTotal = f.departMinutes + f.duration;
      const endDateStr = f.nextDay || endMinutesTotal >= 1440 ? shiftDate(legKey === "return" ? state.returnDate : state.departDate, 1) : (legKey === "return" ? state.returnDate : state.departDate);
      const endH = String(Math.floor((endMinutesTotal % 1440) / 60)).padStart(2, "0");
      const endM = String(endMinutesTotal % 60).padStart(2, "0");
      const fromA = findAirport(f.origin),
        toA = findAirport(f.destination);
      ics += `BEGIN:VEVENT\r\nUID:${f.id}@60kmore.com\r\nDTSTART:${dateStr}T${startH}${startM}00\r\nDTEND:${endDateStr.replace(/-/g, "")}T${endH}${endM}00\r\nSUMMARY:Flight ${f.flightNumber} ${fromA.city} to ${toA.city}\r\nDESCRIPTION:${f.airline.name} ${f.flightNumber}, Booking Ref ${state.bookingRef}\r\nLOCATION:${fromA.name}\r\nEND:VEVENT\r\n`;
    });
    ics += "END:VCALENDAR\r\n";

    const blob = new Blob([ics], { type: "text/calendar" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `60kmore-${state.bookingRef}.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  function shiftDate(dateStr, days) {
    const d = new Date(dateStr + "T00:00:00");
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }

  $("newBookingBtn").addEventListener("click", resetApp);

  function resetApp() {
    Object.assign(state, {
      tripType: "roundtrip",
      originCode: "",
      destCode: "",
      legs: {},
      currentLeg: "outbound",
      passengers: [],
      contact: { email: "", phone: "", specialAssistance: false },
      seatQueue: [],
      seatQueueIndex: 0,
      seatMaps: {},
      seatSelections: { outbound: {}, return: {} },
      seatFees: { outbound: {}, return: {} },
      bookingRef: "",
    });
    $("searchForm").reset();
    document.querySelectorAll(".trip-type-btn").forEach((b) => b.classList.remove("active"));
    document.querySelector('.trip-type-btn[data-trip="roundtrip"]').classList.add("active");
    $("returnDateField").style.display = "";
    $("originCode").value = "";
    $("destCode").value = "";
    state.adults = 1;
    state.children = 0;
    state.cabinClass = "economy";
    $("adultsCount").textContent = "1";
    $("childrenCount").textContent = "0";
    $("cabinClass").value = "economy";
    updatePaxSummaryText();
    const today = new Date();
    const iso = today.toISOString().slice(0, 10);
    $("departDate").value = iso;
    $("returnDate").value = new Date(today.getTime() + 7 * 86400000).toISOString().slice(0, 10);
    showScreen("search");
  }

  /* ===================== Init ===================== */
  async function initApp() {
    updatePaxSummaryText();
    try {
      await loadReferenceData();
    } catch (err) {
      showScreen("search");
      showError(
        $("searchError"),
        "Couldn't load flight data from the server. Make sure the Flask backend is running (python server.py in the flight-booking-app folder), then reload this page."
      );
      document.querySelector(".btn-search").disabled = true;
      return;
    }
    showScreen("search");
  }
  initApp();
})();
