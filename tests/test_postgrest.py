"""Prueba integral local. Véase ACTUALIZACION-VIAJES.md para las dependencias."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from uuid import uuid4

import playwright
from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
ADMIN = "00000000-0000-0000-0000-000000000001"
OPERATOR = "00000000-0000-0000-0000-000000000002"


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def scenario(browser, port, width, height):
    node = shutil.which("node") or Path(playwright.__file__).parent / "driver" / ("node.exe" if os.name == "nt" else "node")
    local_api = None
    engine = None
    if os.environ.get("POSTGREST_TEST_BIN"):
        from native_postgrest import NativePostgrest
        local_api = NativePostgrest(ROOT, ADMIN, OPERATOR)
    else:
        engine = subprocess.Popen([node, ROOT / "tests/database.mjs"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  text=True, encoding="utf-8")
    context = browser.new_context(viewport={"width": width, "height": height}, service_workers="block",
                                  color_scheme="dark" if width==320 else "light")
    page = context.new_page()
    page.set_default_timeout(6500)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    dialogs = []
    def accept(dialog):
        dialogs.append(dialog.message)
        dialog.accept()
    page.on("dialog", accept)
    cut_response = False
    saved_request = None

    def call(method, path, body=None, user=OPERATOR, representation=False):
        if local_api:
            return local_api.call(method,path,body,user,representation)
        request = dict(method=method, url="https://test.supabase.co/rest/v1/" + path,
                       body=body, user=user, representation=representation)
        engine.stdin.write(json.dumps(request) + "\n")
        engine.stdin.flush()
        return json.loads(engine.stdout.readline())

    def route(r):
        nonlocal cut_response, saved_request
        req = r.request
        url = urlsplit(req.url)
        if url.path == "/cloud-config.js":
            return r.fulfill(body="window.RECICLAJE_CLOUD={url:'https://test.supabase.co',publishableKey:'test'};", content_type="text/javascript")
        if url.hostname == "127.0.0.1":
            return r.continue_()
        assert url.hostname == "test.supabase.co"
        if url.path.startswith("/auth/v1/"):
            if url.path.endswith("logout"):
                return r.fulfill(status=204)
            uid = ADMIN if req.post_data_json["email"].startswith("admin") else OPERATOR
            return r.fulfill(json={"access_token": uid, "user": {"id": uid}})
        path = req.url.split("/rest/v1/")[1]
        result = call(req.method, path, req.post_data_json if req.post_data else None,
                      req.headers["authorization"].split()[1], req.headers.get("prefer") == "return=representation")
        if path == "rpc/add_trip_weighing" and cut_response and result["status"] == 200:
            cut_response = False
            saved_request = req.post_data_json
            return r.abort("connectionreset")
        if result["data"] is None:
            return r.fulfill(status=result["status"], body="")
        return r.fulfill(status=result["status"], json=result["data"])

    def login(who):
        page.locator("#email").fill(who + "@prueba.test")
        page.locator("#password").fill("prueba-local")
        page.locator("#login button").click()
        expect(page.locator("#nav")).to_be_visible()

    def nav(view):
        page.locator(f'nav [data-view="{view}"]').click()
        expect(page.locator("#workspace")).not_to_have_attribute("inert", "")

    def save_dialog():
        page.locator("#editForm button.primary").click()
        expect(page.locator("#editor")).not_to_be_visible()

    def quick(name):
        page.locator("#quickClient").click()
        page.locator("#clientName").fill(name)
        save_dialog()
        expect(page.locator("#lookup")).to_have_value(name)

    def start(name, op):
        page.locator("#" + op).click()
        expect(page.locator("#" + op)).to_have_attribute("aria-pressed", "true")
        page.locator("#startTrip button.primary").click()
        expect(page.locator("#activeClient")).to_have_text(name)
        expect(page.locator("#activeTrip")).to_be_visible()

    def weight(gross):
        page.locator("#material").select_option("PET")
        page.locator("#gross").fill(str(gross))

    def layout():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        for btn in page.locator("nav button").all():
            box = btn.bounding_box()
            assert box["height"] >= 44 and box["width"] >= 44

    try:
        if engine:
            assert json.loads(engine.stdout.readline())["ready"]
        page.route("**/*", route)
        page.goto(f"http://127.0.0.1:{port}/")
        expect(page.locator("#login h1")).to_have_text("Planta de Procesamiento de Polímeros Santi V")
        assert page.locator(".brand-logo").evaluate("(img)=>img.complete && img.naturalWidth>0")
        login("operador")
        assert page.locator("nav button").all_text_contents() == ["Anotar", "Viajes", "Clientes", "Ajustes"]
        nav("ajustes")
        expect(page.locator("#users")).not_to_be_visible()
        page.locator("#newMaterial").click()
        page.locator("#itemName").fill("Cartón")
        save_dialog()
        page.locator("#materialList .row").filter(has_text="PET").get_by_text("Editar").click()
        page.locator("#price").fill("1100")
        save_dialog()
        page.get_by_text("Pesos fijos", exact=True).click()
        page.locator("#newTare").click()
        page.locator("#itemName").fill("Tula")
        page.locator("#tareKg").fill("2")
        save_dialog()
        # Respuestas mínimas 201 y 204 y mensaje de error de PostgreSQL.
        for method, path, body in [("POST", "tares", {"name": "Caja", "kg": 1}),
                                   ("PATCH", "tares?name=eq.Caja", {"kg": 2})]:
            assert page.evaluate("([m,p,b])=>cloudRequest(p,{method:m,body:JSON.stringify(b)})",[method,path,body]) is None
        page.locator("#newTare").click()
        page.locator("#itemName").fill("Tula")
        page.locator("#tareKg").fill("2")
        page.locator("#editForm button.primary").click()
        expect(page.locator("#formMessage")).to_contain_text("duplicate key")
        page.locator("#cancel").click()

        nav("anotar")
        quick("Doña Sandra")
        page.locator("#lookup").fill("dona")
        page.locator("#suggestions button").filter(has_text="Doña Sandra").click()
        for sites, error in [([], "ninguna sede activa"), ([{"name":"A","active":True},{"name":"B","active":True}], "varias sedes activas")]:
            page.route("**/sites?*", lambda r: r.fulfill(json=[] if "name=gt." in r.request.url else sites))
            page.locator("#startTrip button.primary").click()
            expect(page.locator("#siteError")).to_contain_text(error)
            expect(page.locator("#activeTrip")).to_be_hidden()
            page.unroute("**/sites?*")
        start("Doña Sandra", "compra")
        layout()
        nav("ajustes")
        page.locator("#newMaterial").click()
        page.locator("#itemName").fill("Soplado")
        save_dialog()
        page.locator("#tareList .row").filter(has_text="Caja").get_by_text("Editar").click()
        page.locator("#itemName").fill("Cargador 2")
        page.locator("#tareKg").fill("70")
        save_dialog()
        nav("anotar")
        weight(100)
        page.locator("#fixed").select_option("Tula")
        page.locator("#fixed").select_option("Cargador 2")
        expect(page.locator("#net")).to_have_text("30 kg")
        page.locator("#bags").check()
        page.locator("#plus").click()
        page.locator("#gross").fill("74")
        page.locator("#saveWeight").click()
        expect(page.locator("#message")).to_contain_text("Revisa")
        expect(page.locator("#gross")).to_have_value("74")
        page.locator("#gross").fill("100")
        expect(page.locator("#net")).to_have_text("26 kg")
        page.locator("#saveWeight").click()
        expect(page.locator("#workingRows")).to_contain_text("26 kg")
        expect(page.locator("#gross")).to_be_focused()
        page.locator("#fixed").select_option("")
        page.locator("#minus").click()
        for i in range(1,40):
            material="Soplado" if i%4==1 else "Cartón" if i%8==2 else "PET"
            page.locator("#material").select_option(material)
            if i==1:
                page.locator("#bags").check()
                page.locator("#bags").uncheck()
            page.locator("#gross").fill("10")
            expect(page.locator("#net")).to_have_text("8 kg" if material=="PET" else "10 kg")
            if i==3: cut_response=True
            page.locator("#saveWeight").click()
            if i==3:
                expect(page.locator("#retry")).to_be_visible()
                page.reload()
                expect(page.locator("#bags")).to_be_checked()
                page.locator("#retry").click()
            expect(page.locator("#workingRows")).to_contain_text(f"{i+1} pesajes")
            expect(page.locator("#pending")).not_to_be_visible()
        layout()
        for label,count,net in [("PET",25,218),("Soplado",10,100),("Cartón",5,50),("General",40,368)]:
            page.get_by_role("button",name=f"{label} ({count})",exact=True).click()
            expect(page.locator("#workingRows tbody tr")).to_have_count(count)
            if label=="PET":
                expect(page.locator("#workingRows tbody tr").first.locator("td").first).to_have_text("40")
            expect(page.locator("#workingRows")).to_contain_text(f"Neto {net} kg")
        nav("ajustes")
        page.get_by_text("Pesos fijos",exact=True).click()
        page.locator("#tareList .row").filter(has_text="Cargador 2").get_by_text("Editar").click()
        page.get_by_text("Desactivar peso fijo",exact=True).click()
        page.locator("#bagSettings").click()
        page.locator("#bagKg").fill("3")
        save_dialog()
        nav("anotar")
        expect(page.locator("#bagRate")).to_contain_text("3 kg")
        expect(page.locator("#fixed option[value='Cargador 2']")).to_have_count(0)
        expect(page.locator("#workingRows")).to_contain_text("Neto 368 kg")
        sandra = saved_request["p_trip"]

        page.locator("#switchTrip").click()
        quick("Don Ever")
        start("Don Ever", "venta")
        page.locator("#material").select_option("Cartón")
        page.locator("#gross").fill("24")
        page.locator("#saveWeight").click()
        expect(page.locator("#workingRows")).to_contain_text("Neto 24 kg")
        ever = page.evaluate("activeId")
        assert ever != sandra
        assert call("POST","rpc/add_trip_weighing",{**saved_request,"p_trip":ever})["status"] == 400
        page.locator("#finish").click()
        expect(page.locator("#tripDetail")).to_contain_text("finalizado")
        nav("anotar")
        page.locator("#openTrips").get_by_role("button",name="Continuar",exact=True).click()
        expect(page.locator("#activeClient")).to_have_text("Doña Sandra")
        page.locator("#finish").click()
        expect(page.locator("#tripDetail")).to_contain_text("40 pesajes")
        assert call("POST","rpc/add_trip_weighing",saved_request)["status"] == 200
        rejected = call("POST","rpc/add_trip_weighing",{**saved_request,"p_id":str(uuid4())})
        assert "finalizado" in rejected["data"]["message"]
        assert call("POST","rpc/finish_trip",{"p_trip":sandra})["status"] == 200
        expect(page.locator("#tripDetail")).not_to_contain_text("Corregir")

        nav("clientes")
        for name, other in [("Doña Sandra","Don Ever"),("Don Ever","Doña Sandra")]:
            page.locator("#clientSearch").fill(name)
            page.locator("#clientsList button").filter(has_text="Historial").click()
            expect(page.locator("#history")).to_contain_text(name)
            expect(page.locator("#history")).not_to_contain_text(other)
            expect(page.locator("#clientListView")).to_be_hidden()
            if name=="Doña Sandra":
                page.locator("#histMat").select_option("PET")
                expect(page.locator("#history")).to_contain_text("218 kg")
                page.locator("#histOp").select_option("venta")
                expect(page.locator("#history")).to_contain_text("0 viajes")
                page.locator("#histOp").select_option("compra")
                page.locator("#fromDate").fill("2099-01-01")
                expect(page.locator("#history")).to_contain_text("0 viajes")
                page.locator("#fromDate").fill("")
                page.locator("#history").get_by_text("Ver viaje").click()
                expect(page.locator("#generalTrips")).to_be_hidden()
                expect(page.locator("#tripDetail")).to_contain_text("40 pesajes")
                page.get_by_text("Volver al cliente").click()
            page.locator("#backClients").click()
        page.locator("#newClient").click()
        page.locator("#clientName").fill("Dona Sandra")
        expect(page.locator("#fields")).to_contain_text("Posible duplicado")
        page.locator("#cancel").click()
        page.locator("#clientsList").get_by_text("Editar").click()
        page.locator("#enabled").uncheck()
        save_dialog()
        expect(page.locator("#clientsList")).to_contain_text("Inactivo")
        expect(page.locator("#history")).to_be_empty()
        nav("anotar")
        page.locator("#lookup").fill("Ever")
        expect(page.locator("#suggestions")).to_have_text("Sin coincidencias.")
        nav("viajes")
        page.get_by_text("Registros y resumen",exact=True).click()
        page.locator("#period").select_option("0")
        page.locator("#origin").select_option("legacy")
        expect(page.locator("#reportRows")).to_contain_text("Proveedor anterior")
        with page.expect_download() as downloaded:
            page.locator("#export").click()
        csv = Path(downloaded.value.path()).read_text(encoding="utf-8-sig")
        assert "26600" in csv and "Proveedor anterior" in csv and "Doña Sandra" not in csv
        page.locator("#signOut").click()
        login("admin")
        nav("ajustes")
        page.locator("#users summary").click()
        expect(page.locator("#role-"+OPERATOR+"-administrator")).not_to_be_checked()
        page.locator("#role-"+OPERATOR+"-weigher").click()
        expect(page.locator("#role-"+OPERATOR+"-weigher")).to_be_checked()
        nav("viajes")
        page.get_by_text("Registros y resumen",exact=True).click()
        page.locator("#origin").select_option("legacy")
        page.locator("#reportRows").get_by_text("Corregir").click()
        page.locator("#correctGross").fill("41")
        page.locator("#reason").fill("Verificación de báscula")
        save_dialog()
        expect(page.locator("#reportRows")).to_contain_text("39 kg")
        audit=call("GET","weighing_history",user=ADMIN)["data"]
        assert len(audit)==1 and audit[0]["changed_by"]==ADMIN and audit[0]["reason"]=="Verificación de báscula"
        assert float(audit[0]["old_value"]["total_cop"])==26600 and float(audit[0]["new_value"]["price_kg"])==700
        assert call("GET","weighing_history",user=OPERATOR)["data"]==[]
        layout()
        assert not errors, errors
        if local_api:
            trip = dict(p_id=str(uuid4()),p_client=call("GET","clients?name=eq.Do%C3%B1a%20Sandra")["data"][0]["id"],
                        p_site="Patio",p_operation="venta",p_responsible=OPERATOR)
            weight_args = {**saved_request,"p_trip":trip["p_id"],"p_id":str(uuid4())}
            with ThreadPoolExecutor(max_workers=3) as pool:
                for func,args in [("start_trip",trip),("add_trip_weighing",weight_args)]:
                    writes = [pool.submit(call,"POST","rpc/"+func,args) for _ in range(3)]
                    assert all(w.result()["status"]==200 for w in writes)
                later = {**weight_args,"p_id":str(uuid4())}
                closing = pool.submit(call,"POST","rpc/finish_trip",{"p_trip":trip["p_id"]})
                adding = pool.submit(call,"POST","rpc/add_trip_weighing",later)
                assert closing.result()["status"]==200
                accepted = adding.result()
                assert accepted["status"]==200 or "finalizado" in accepted["data"]["message"]
            rows = call("GET","weighings?trip_id=eq."+trip["p_id"])["data"]
            assert len(rows)==1+(accepted["status"]==200)
            assert call("GET","trips?id=eq."+trip["p_id"])["data"][0]["status"]=="finalizado"
        print(f"OK {width}x{height}: migración, RLS, viajes, 201/204, reintento, historial, catálogo y CSV")
    finally:
        context.close()
        if engine:
            engine.stdin.close()
            engine.wait(timeout=20)
        if local_api:
            local_api.close()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler,directory=ROOT/"app")) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        with sync_playwright() as pw:
            edge = Path("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")
            browser = pw.chromium.launch(executable_path=str(edge) if edge.exists() else None)
            for size in [(1280,800),(375,812),(320,720)]:
                scenario(browser,server.server_port,*size)
            browser.close()
        server.shutdown()
