from app.api import admin, auth

ROUTERS = [auth.router, admin.router]
