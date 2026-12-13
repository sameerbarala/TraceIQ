from app.api import admin, auth, evaluation, incidents, recovery, reports, system

ROUTERS = [auth.router, admin.router, system.router, incidents.router, recovery.router, reports.router, evaluation.router]
