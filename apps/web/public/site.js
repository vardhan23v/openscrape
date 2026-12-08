/* OpenScrape site interactions. No dependencies, no network calls. */
(function () {
  "use strict";

  var $ = function (selector, root) {
    return (root || document).querySelector(selector);
  };
  var $$ = function (selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  };

  /* Reveal animations only run when scripting is available. */
  document.documentElement.classList.add("js");

  /* Mobile navigation ---------------------------------------------------- */
  var toggle = $(".nav-toggle");
  var menu = $("#mobile-menu");
  var header = $(".site-header");

  if (header) {
    var onScroll = function () {
      header.classList.toggle("scrolled", window.scrollY > 8);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  if (toggle && menu) {
    toggle.addEventListener("click", function () {
      var open = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!open));
      menu.classList.toggle("open", !open);
    });

    $$("a", menu).forEach(function (link) {
      link.addEventListener("click", function () {
        toggle.setAttribute("aria-expanded", "false");
        menu.classList.remove("open");
      });
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
        toggle.setAttribute("aria-expanded", "false");
        menu.classList.remove("open");
        toggle.focus();
      }
    });
  }

  /* Code tabs ------------------------------------------------------------ */
  $$("[data-tabs]").forEach(function (group) {
    var tabs = $$("[role='tab']", group);
    var panels = $$("[role='tabpanel']", group);

    function select(tab) {
      tabs.forEach(function (item) {
        var active = item === tab;
        item.setAttribute("aria-selected", String(active));
        item.setAttribute("tabindex", active ? "0" : "-1");
      });
      panels.forEach(function (panel) {
        var active = panel.id === tab.getAttribute("aria-controls");
        panel.classList.toggle("active", active);
        panel.classList.toggle("anim-in", active);
        panel.hidden = !active;
        if (active) {
          panel.classList.remove("anim-in");
          void panel.offsetWidth;
          panel.classList.add("anim-in");
        }
      });
    }

    tabs.forEach(function (tab, index) {
      tab.addEventListener("click", function () {
        select(tab);
      });
      tab.addEventListener("keydown", function (event) {
        var next = null;
        if (event.key === "ArrowRight" || event.key === "ArrowDown") {
          next = tabs[(index + 1) % tabs.length];
        } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
          next = tabs[(index - 1 + tabs.length) % tabs.length];
        } else if (event.key === "Home") {
          next = tabs[0];
        } else if (event.key === "End") {
          next = tabs[tabs.length - 1];
        }
        if (next) {
          event.preventDefault();
          select(next);
          next.focus();
        }
      });
    });
  });

  /* Copy buttons --------------------------------------------------------- */
  $$("[data-copy]").forEach(function (button) {
    button.addEventListener("click", function () {
      var target = $(button.getAttribute("data-copy"));
      if (!target) return;
      var text = target.textContent || "";
      var done = function () {
        var label = button.textContent;
        button.textContent = "Copied";
        button.classList.add("copied");
        window.setTimeout(function () {
          button.textContent = label;
          button.classList.remove("copied");
        }, 1600);
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done, function () {});
      } else {
        var area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        try {
          document.execCommand("copy");
          done();
        } catch (error) {
          /* Copy is a convenience; never throw from it. */
        }
        document.body.removeChild(area);
      }
    });
  });

  /* Reveal on scroll ----------------------------------------------------- */
  if ("IntersectionObserver" in window) {
    var reveal = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            reveal.unobserve(entry.target);
          }
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.05 }
    );
    $$(".reveal").forEach(function (el) {
      reveal.observe(el);
    });
  } else {
    $$(".reveal").forEach(function (el) {
      el.classList.add("is-visible");
    });
  }

  /* Playground builder --------------------------------------------------- */
  var form = $("#demo-form");
  if (form) {
    var operation = $("#demo-operation");
    var urlInput = $("#demo-url");
    var format = $("#demo-format");
    var modeInput = $("#demo-mode");
    var target = $("#demo-output");
    var summary = $("#demo-summary");

    var examples = {
      scrape: {
        path: "/v1/scrape",
        body: function (url, fmt, mode) {
          return {
            url: url,
            formats: [fmt],
            mode: mode,
            render: "auto",
            onlyMainContent: true,
          };
        },
      },
      crawl: {
        path: "/v1/crawl",
        body: function (url, fmt, mode) {
          return { url: url, limit: 20, maxDepth: 2, formats: [fmt], mode: mode };
        },
      },
      map: {
        path: "/v1/map",
        body: function (url) {
          return { url: url, limit: 200, includeSitemaps: true };
        },
      },
      extract: {
        path: "/v1/extract",
        body: function (url) {
          return {
            url: url,
            prompt: "Extract the page title, author and published date.",
          };
        },
      },
    };

    function current() {
      var key = operation.value;
      var example = examples[key] || examples.scrape;
      var url = urlInput.value.trim() || "https://example.com";
      var fmt = format.value;
      var mode = modeInput ? modeInput.value : "clean";
      return {
        key: key,
        path: example.path,
        body: example.body(url, fmt, mode),
      };
    }

    function render() {
      if (!target) return;
      var request = current();
      var json = JSON.stringify(request.body, null, 2);
      var curl =
        "curl -s http://localhost:3000" +
        request.path +
        " \\\n  -H 'content-type: application/json' \\\n  -H 'authorization: Bearer $OPENSCRAPE_API_KEY' \\\n  -d '" +
        JSON.stringify(request.body) +
        "'";

      target.textContent =
        "// Request preview — nothing is sent.\n" +
        "POST " +
        request.path +
        "\n\n" +
        json +
        "\n\n// Equivalent curl\n" +
        curl;

      if (summary) {
        summary.textContent = request.key + " · demo preview";
      }

      var response = $("#demo-response");
      if (response) {
        var shape = {
          success: true,
          data: { "…": "returned by your deployment" },
          meta: { requestId: "req_…" },
        };
        if (request.key === "crawl") {
          shape.data = { id: "crawl_…", status: "queued" };
        }
        if (request.key === "map") {
          shape.data = { urls: ["https://example.com/…"] };
        }
        if (request.key === "extract") {
          shape.data = { results: [{ url: "https://example.com", data: { "…": "…" } }] };
        }
        response.textContent =
          "// Response envelope shape (static example, not a live result)\n" +
          JSON.stringify(shape, null, 2);
      }
    }

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      render();
    });
    [operation, format, modeInput].forEach(function (input) {
      if (input) input.addEventListener("change", render);
    });
    urlInput.addEventListener("input", render);
    render();
  }

  /* Year ----------------------------------------------------------------- */
  $$("[data-year]").forEach(function (el) {
    el.textContent = String(new Date().getFullYear());
  });
})();
