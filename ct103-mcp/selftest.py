import asyncio
import urllib.error
import urllib.request
from mcp import ClientSession
try:
    from mcp.client.streamable_http import streamablehttp_client as client
except ImportError:
    from mcp.client.streamable_http import streamable_http_client as client

URL = "http://127.0.0.1:8001/mcp"


async def main():
    try:
        urllib.request.urlopen(URL, timeout=5)
        print("NO-TOKEN TEST: request allowed - BAD")
    except urllib.error.HTTPError as e:
        print("no-token test code:", e.code)
    tok = open("/etc/localai/mcp_token").read().strip()
    async with client(URL, headers={"Authorization": "Bearer " + tok}) as (r, w, _):
        async with ClientSession(r, w) as s:
            await s.initialize()
            print("tools:", [t.name for t in (await s.list_tools()).tools])
            for name, args in (("cluster_query", {"topic": "status"}), ("cluster_query", {"topic": "guests"}),
                               ("get_guest", {"vmid": 103})):
                res = await s.call_tool(name, args)
                print("==", name, args)
                print(res.content[0].text)
            for name, args in (("repo_list", {"path": ""}), ("repo_read", {"path": "ct103-chat/config.json", "start_line": 1}),
                               ("repo_search", {"query": "LMS_URL", "path": "ct103-chat"}), ("repo_log", {"count": 3}),
                               ("repo_read", {"path": "../../etc/passwd"}), ("repo_list", {"path": "/etc"}),
                               ("repo_search", {"query": "", "path": ""})):
                res = await s.call_tool(name, args)
                print("==", name, args)
                print(res.content[0].text[:300])

asyncio.run(main())
