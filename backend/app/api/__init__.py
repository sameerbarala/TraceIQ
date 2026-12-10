from app.api import admin, auth, evaluation, incidents, lab, recovery, reports, system

ROUTERS = [auth.router, admin.router, system.router, incidents.router, recovery.router, reports.router, lab.router,
           evaluation.router]
