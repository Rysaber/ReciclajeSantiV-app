"""Entorno opcional de integración. Crea un clúster temporal y escucha solo en loopback."""
import json
import os
import secrets
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import jwt
import psycopg


def local_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class NativePostgrest:
    def __init__(self, root, admin, operator):
        self.tmp = tempfile.TemporaryDirectory(prefix="reciclaje-pg-")
        self.path = Path(self.tmp.name)
        self.bin = Path(os.environ["PG_TEST_BIN"])
        self.secret = secrets.token_hex(32)
        self.log = (self.path / "rest.log").open("wb")
        self.running = False
        self.rest = None
        try:
            pgport = local_port()
            password = secrets.token_hex(20)
            pwfile = self.path / "password"
            pwfile.write_text(password, encoding="ascii")
            cluster = str(self.path / "cluster")
            subprocess.run([self.bin/"initdb", "-D", cluster, "-U", "postgres", "-A", "scram-sha-256",
                            "--encoding=UTF8", "--locale=C", "--pwfile", pwfile], check=True, stdout=subprocess.DEVNULL)
            subprocess.run([self.bin/"pg_ctl", "-D", cluster, "-l", str(self.path/"pg.log"),
                            "-o", f"-h 127.0.0.1 -p {pgport}", "-w", "start"], check=True, stdout=subprocess.DEVNULL)
            self.running = True
            with psycopg.connect(host="127.0.0.1", port=pgport, dbname="postgres", user="postgres", password=password,
                                 autocommit=True) as db:
                db.execute("create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key)")
                db.execute("""create function auth.uid() returns uuid language sql stable as $$
                    select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
                    grant usage on schema auth to anon,authenticated;""")
                db.execute((root/"sql/01-esquema.sql").read_text(encoding="utf-8"))
                db.execute("insert into auth.users values (%s),(%s)", (admin,operator))
                db.execute("""insert into people values (%s,'Admin Prueba',true,true,true,true),
                           (%s,'Operador Prueba',false,false,false,true)""", (admin,operator))
                db.execute("insert into materials values ('PET',10,1000,true); insert into sites values ('Patio',true)")
                db.execute("""insert into weighings(material,gross_kg,discount_kg,price_kg,site,weighed_by,recorded_by,provider)
                    values ('PET',40,2,700,'Patio',%s,%s,'Proveedor anterior')""",(admin,admin))
                db.execute((root/"sql/03-clientes-y-viajes.sql").read_text(encoding="utf-8"))
                db.execute((root/"sql/04-descuentos.sql").read_text(encoding="utf-8"))
                db.execute("create role test_gateway login noinherit password '" + password + "'")
                db.execute("grant authenticated,anon to test_gateway")
            port = local_port()
            self.base = f"http://127.0.0.1:{port}/"
            env = dict(os.environ, PGRST_DB_URI=f"postgresql://test_gateway:{password}@127.0.0.1:{pgport}/postgres",
                       PGRST_SERVER_HOST="127.0.0.1", PGRST_SERVER_PORT=str(port), PGRST_JWT_SECRET=self.secret,
                       PGRST_DB_ANON_ROLE="anon", PGRST_DB_SCHEMAS="public", PGRST_DB_MAX_ROWS="4")
            self.rest = subprocess.Popen([os.environ["POSTGREST_TEST_BIN"]], env=env, stdout=self.log, stderr=self.log)
            for _ in range(100):
                if self.rest.poll() is not None:
                    raise RuntimeError("PostgREST no arrancó. Comprueba que libpq esté en PATH.")
                try:
                    with urlopen(self.base, timeout=1) as response:
                        if response.status == 200:
                            break
                except URLError:
                    time.sleep(.1)
            else:
                raise RuntimeError("PostgREST no arrancó en loopback")
        except BaseException:
            self.close()
            raise

    def call(self, method, path, body, user, representation):
        token = jwt.encode({"role":"authenticated", "sub":user, "exp":int(time.time())+300}, self.secret, algorithm="HS256")
        headers = {"Content-Type":"application/json", "Authorization":"Bearer "+token}
        if representation:
            headers["Prefer"] = "return=representation"
        req = Request(self.base + path, method=method, headers=headers,
                      data=json.dumps(body).encode() if body is not None else None)
        try:
            response = urlopen(req, timeout=5)
        except HTTPError as error:
            response = error
        with response:
            raw = response.read()
            return {"status":response.status, "data":json.loads(raw) if raw.strip() else None}

    def close(self):
        if self.rest:
            self.rest.terminate()
            self.rest.wait(timeout=10)
        if self.running:
            subprocess.run([self.bin/"pg_ctl","-D",self.path/"cluster","-m","fast","-w","stop"],
                           check=True, stdout=subprocess.DEVNULL)
        self.log.close()
        self.tmp.cleanup()
