# MiniMax Web MCP

一个独立的 MiniMax Web MCP 服务，提供 `minimax_login`、`web_search` 和 `web_fetch`。使用仓库内打包的 MiniMax Code OAuth 核心完成设备授权和自动刷新，不依赖安装 MiniMax Code。

已通过中国区真实设备授权，并通过 stdio MCP 成功调用一次搜索；实际计费、其他地区和 Docker 镜像尚未验证。此项目使用的是 MiniMax Code 源码中的服务端接口，接口和账户权限可能发生变化；不是 MiniMax 官方发布的独立 MCP 服务。

- `web_search` 使用登录的 MiniMax 账号调用搜索服务。
- `web_fetch` 默认由 MCP 服务所在设备直接抓取公共网页，并不经过 MiniMax 账号。设置 `MINIMAX_WEB_FETCH_MODE=server` 可尝试通过 MiniMax 服务抓取 GET 请求；具体可用性及扣费取决于账户和服务端，HEAD 始终本地执行。服务端模式失败时会返回错误，不会静默切换至本地。
- 仅允许公共 HTTP(S) 地址；限制本地和私网地址、重定向以及响应大小。抓取结果可能包含不可信网页内容。
- MiniMax 账户 OAuth 凭据仅保存在数据目录；其他 agent 接触的是单独设置的 MCP 访问令牌。可以在授权后使用 status 查看登录状态。

## 给 Docker 中的 Hermes 使用

将本目录复制到运行 Hermes 的机器。以下示例假设 Hermes 和本服务在同一台 Docker 主机的同一 Docker 网络；不需要在 Hermes 容器中安装本项目或 Node.js。

```sh
cd minimax-web-mcp
docker build -t minimax-web-mcp:local .
docker volume create minimax-web-data
```

登录可以在接入 Hermes 后从对话框发起（见下文），也可以在这台机器上使用下面的命令提前登录。中国区为 `cn`，国际区将以下所有命令中的 `cn` 换成 `en`。两个地区使用各自的凭据；登录和服务启动时必须一致。

```sh
docker run --rm -i -v minimax-web-data:/data -e MINIMAX_REGION=cn minimax-web-mcp:local login
```

用手机或电脑浏览器打开命令输出的网址，完成设备授权。确认状态：

```sh
docker run --rm -v minimax-web-data:/data -e MINIMAX_REGION=cn minimax-web-mcp:local status
```

创建一个仅给自己使用的随机 MCP 令牌文件，并启动服务：

```sh
umask 077
printf 'MINIMAX_MCP_TOKEN=%s\n' "$(openssl rand -hex 32)" > minimax-mcp.env
docker network create minimax-mcp-net
docker run -d --name minimax-web-mcp --restart unless-stopped \
  --network minimax-mcp-net --env-file ./minimax-mcp.env \
  -e MINIMAX_REGION=cn -e MINIMAX_MCP_HOST=0.0.0.0 \
  -v minimax-web-data:/data minimax-web-mcp:local http
```

要使用服务端网页抓取，在 `docker run` 中额外加入 `-e MINIMAX_WEB_FETCH_MODE=server`。默认不向宿主机发布端口。在确认 Hermes 容器名称后，将其加入相同网络：

```sh
docker network connect minimax-mcp-net <Hermes容器名>
```

把 `minimax-mcp.env` 中的 `MINIMAX_MCP_TOKEN` 值安全地加入 **Hermes 的** `~/.hermes/.env`，然后在 `~/.hermes/config.yaml` 中合并以下配置（不要覆盖已有配置）：

```yaml
mcp_servers:
  minimax_web:
    url: "http://minimax-web-mcp:8787/mcp"
    headers:
      Authorization: "Bearer ${MINIMAX_MCP_TOKEN}"
    timeout: 130
```

重新加载 Hermes MCP 或重启 Hermes。随后可以对 Hermes 说“登录 MiniMax”，让它调用 `minimax_login` 的 `start`。它会返回浏览器授权链接；在任意设备打开链接，用手机号等方式登录并确认授权，然后让 Hermes 调用 `status` 查询结果。授权链接含设备码，若完整链接已带设备码，通常无需手动输入；过期或服务重启后重新发起。登录等待期间 MCP 服务进程必须保持运行。也可以说“查看 MiniMax 登录状态”。

示例使用 Docker 内部明文 HTTP；访问令牌等同于使用你账号工具的权限，只应在可信网络中传输。跨机器访问请通过 HTTPS 反向代理或可信加密隧道，禁止直接将 HTTP 服务暴露到公网。留意 Docker 网络成员都可能访问这个端口。

查看日志使用 `docker logs minimax-web-mcp`。退出账号可运行同样挂载数据卷的 `docker run --rm -v minimax-web-data:/data -e MINIMAX_REGION=cn minimax-web-mcp:local logout`；退出会尝试撤销凭据。移除容器不会删除数据卷，删除数据卷会删除登录状态。

## 本机 stdio 接入 Codex

需要 Node.js 20.19 或更新版本：

```sh
npm ci
npm run build
MINIMAX_REGION=cn MINIMAX_WEB_DATA_DIR=/absolute/path/to/private/minimax-web-data node src/cli.js login
```

把下面内容合并到 Codex 的 `~/.codex/config.toml`，把路径替换成该机器上的绝对路径：

```toml
[mcp_servers.minimax_web]
command = "node"
args = ["/absolute/path/to/minimax-web-mcp/src/cli.js", "serve"]
tool_timeout_sec = 130

[mcp_servers.minimax_web.env]
MINIMAX_REGION = "cn"
MINIMAX_WEB_DATA_DIR = "/absolute/path/to/private/minimax-web-data"
```

登录和 Codex 启动时必须使用相同的 `MINIMAX_REGION` 和 `MINIMAX_WEB_DATA_DIR`。如果不设置数据目录，默认是运行用户的 `~/.minimax-web-mcp`。也可以让 Codex 通过 HTTP 连接上面的服务，使用它的 `bearer_token_env_var` 配置。

## 命令和环境变量

- MCP 工具 `minimax_login`：`action` 为 `start`（默认）或 `status`；返回 `pending` 时引导用户打开授权网址，完成后查询状态。
- `node src/cli.js login|status|logout|serve|http`；默认命令为 `serve`。
- `MINIMAX_REGION`：`cn`（默认）或 `en`。
- `MINIMAX_WEB_DATA_DIR`：OAuth 状态目录；应仅供运行用户访问。容器镜像默认为 `/data`。
- `MINIMAX_WEB_FETCH_MODE`：`local`（默认）或 `server`。
- HTTP 模式需要至少 32 字节的 `MINIMAX_MCP_TOKEN`；`MINIMAX_MCP_HOST` 默认 `127.0.0.1`，`MINIMAX_MCP_PORT` 默认 `8787`。

HTTP MCP 目前仅支持无状态 Streamable HTTP 的 POST 请求。stdio 和 HTTP 均需通过各自客户端的 MCP 配置接入；HTTP 访问令牌和 MiniMax OAuth 凭据是两种不同的秘密。

## 开发与来源

`npm test` 运行模拟测试。`vendor/oauth-core/src` 来自 `MiniMax-AI/minimax-code` 提交 `17405ed74dc78f592f16e0e486ec6330f31879fc` 的 `packages/oauth-core/src`，许可见 [vendor/oauth-core/LICENSE](vendor/oauth-core/LICENSE)。其余依赖的许可证位于依赖包中。
