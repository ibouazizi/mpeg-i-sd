# SPDX-License-Identifier: GPL-3.0-or-later
"""Small web server for the preview. It listens on this computer only."""
import functools
import http.server
import os
import threading
import urllib.parse

_server = None
_roots = {'viewer': '', 'scene': ''}


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary', '.mp4': 'video/mp4', '.wasm': 'application/wasm'}

    def translate_path(self, path):
        self.directory = _roots['viewer']
        if path.startswith('/scene/'):
            self.directory, path = _roots['scene'], path[len('/scene'):]
        return super().translate_path(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)

    def log_message(self, *args):
        pass


def serve(viewer, scene):
    """Address at which the viewer shows the scene."""
    global _server
    _roots.update(viewer=viewer, scene=os.path.dirname(scene))
    if _server is None:
        _server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=viewer))
        threading.Thread(target=_server.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{_server.server_address[1]}/?url=scene/{urllib.parse.quote(os.path.basename(scene))}'


def stop():
    global _server
    if _server:
        _server.shutdown()
        _server.server_close()
        _server = None
