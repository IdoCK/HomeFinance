"""FastAPI layer over the existing finance engine. Thin: routers call modules/."""
from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from modules import database as db
from modules.paths import bundle_dir
from backend.api import analysis, budgets, categories, events, fx, goals, imports, insights, networth, overview, people, recurring, transactions, vendors
from backend.api import checklist, dashboard, home, intake, planning, sources

# Bundled, read-only resources: the project root in dev, PyInstaller's extraction
# dir in the frozen exe. Both keep web/dist and docs at the same relative paths.
DIST_DIR = bundle_dir() / "web" / "dist"
GUIDE_FILE = bundle_dir() / "docs" / "USER_GUIDE.html"

health = APIRouter()


class AppStaticFiles(StaticFiles):
    """Serve only known application routes through the React shell."""
    async def get_response(self, path, scope):
        routes = {'trends','plan','security','sources','transactions','analysis','budgets','recurring',
                  'goals','networth','events','studio','settings','insights','import','guide'}
        if path.strip('/') in routes | {'', '.', 'index.html'} and scope['method'] in ('GET', 'HEAD'):
            response = await super().get_response('index.html', scope)
            response.headers['Cache-Control'] = 'no-store'
            launch_id = getattr(scope['app'].state, 'launch_id', None)
            if launch_id:
                response.headers['X-HomeFinance-Launch'] = launch_id
            return response
        return await super().get_response(path, scope)


@health.get("/health")
def health_check():
    return {"status": "ok"}


def create_app() -> FastAPI:
    db.init_db()
    db.seed_fx_display_rate()  # starter USD/ILS rate so the currency toggle converts
    app = FastAPI(title="HomeFinance API")

    # Dev only: the Vite dev server runs on :5173 and calls the API on :8000.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    from backend.api.updates import router as update_router
    app.include_router(update_router, prefix="/api")
    app.include_router(health, prefix="/api")
    app.include_router(people.router, prefix="/api")
    app.include_router(transactions.router, prefix="/api")
    app.include_router(overview.router, prefix="/api")
    app.include_router(checklist.router, prefix="/api")
    app.include_router(dashboard.router, prefix="/api")
    app.include_router(home.router, prefix="/api")
    app.include_router(budgets.router, prefix="/api")
    app.include_router(recurring.router, prefix="/api")
    app.include_router(goals.router, prefix="/api")
    app.include_router(networth.router, prefix="/api")
    app.include_router(categories.router, prefix="/api")
    app.include_router(vendors.router, prefix="/api")
    app.include_router(insights.router, prefix="/api")
    app.include_router(imports.router, prefix="/api")
    app.include_router(events.router, prefix="/api")
    app.include_router(analysis.router, prefix="/api")
    app.include_router(fx.router, prefix="/api")
    app.include_router(intake.router, prefix="/api")
    app.include_router(planning.router, prefix="/api")
    app.include_router(sources.router, prefix="/api")

    # Standalone, portable copy of the user guide (docs/USER_GUIDE.html) — a
    # self-contained HTML doc viewable directly, even before the SPA is built.
    # The in-app "/guide" route renders the same content natively (web/src/pages/
    # Guide.tsx), so it isn't embedded here. Served under /api so the Vite dev
    # proxy reaches it, and registered BEFORE the catch-all SPA mount so it wins.
    @app.get("/api/guide", include_in_schema=False)
    def guide():
        return FileResponse(GUIDE_FILE, media_type="text/html")

    # Production: serve the built SPA from web/dist when it exists. Absent in dev,
    # where there's no frontend yet -- send the bare root to the API docs so
    # http://localhost:8000 lands somewhere useful instead of a 404.
    if DIST_DIR.is_dir():
        app.mount("/", AppStaticFiles(directory=DIST_DIR, html=True), name="spa")
    else:
        @app.get("/", include_in_schema=False)
        def root():
            return RedirectResponse(url="/docs")

    return app


# uvicorn imports this module-level `app` (target "backend.main:app"). Note: importing
# backend.main therefore calls create_app() -> db.init_db() against the real data/finance.db.
# Tests must monkeypatch database.DB_PATH (and reload this module) BEFORE importing it.
app = create_app()
