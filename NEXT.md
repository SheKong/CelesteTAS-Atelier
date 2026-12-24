# 新版（/next）

新版收"一处优化点"：做成的改动和还差一点的线索。试用期间放在 `/next`，只能看。旧首页、旧接口和旧的 16 张表都不受影响。

仓库是公开的，**只放代码**。清单、按键、说明、线索和路线都在数据库里，测试用的房间和按键是编的。

## 代码在哪

| 路径                                    | 职责                                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `next/`                                 | 页面。`app.ts` 是各页，`compare.ts` 画两条路线，`lead.ts` 算谁早几帧，`core.ts` 是页面、服务端和同步命令共用的规则，`art/` 是顶上的山 |
| `server/next.ts`、`server/next-view.ts` | 只读接口 `/api/next/`，只按需查新表，不经过 `server/store.ts`                                                                         |
| `server/next-official.ts`               | 官方仓库的历史，以及每小时最多一次的检查                                                                                              |
| `scripts/next.ts`                       | 同步命令。`next-build.ts` 算出每一行，`next-sync.ts` 和库里比、写进去                                                                 |
| `scripts/next-online.ts`                | 线上库的账号和备份                                                                                                                    |
| `migrations/002-next.sql`               | 新表，在 `atelier_next` 里，可以重复执行                                                                                              |

官方的 `.tas` 不存进库，只存提交号、日期、作者、帧数和每间房按键的指纹。页面要看原文时，服务端按提交号从 GitHub 现取。

时间在接口里都是 UTC，页面按看的人的时区显示（`next/time.ts`）。条目和收录版只记上传时间，从 `syncs` 表算出来：每次真写，那里记一行，写着什么时候、谁传的、带来了什么。“更新记录”一页就是这张表。

"目前最快"每次现算，不存标记。官方版更新以后，条目上的"底稿变了""官方已有"也是现算的。清单里写明"官方已有"和提交号的，以清单为准。

## 同步

清单文件夹由维护最快集的人准备，里面是 `fastest.json`、整套 `.tas`、`single/`、`routes/` 和说明汇总。清单里没有的东西（线索、署名、几处说明、官方历史）放在 `.local/next/`，不进仓库。

```sh
npm run next -- sync <清单文件夹>            # 只列出会新增、会改哪几条
npm run next -- sync <清单文件夹> --write    # 看过没问题，真写
```

- 默认写这台电脑上的库。写线上库要加 `--online`，见下一节。
- 同一份跑两遍，第二遍什么都不会多出来。清单里没有了的先留着，加 `--remove` 才删。
- 文件的 SHA-256、计时、每处改动拼回整章、逐帧路线的帧数，有一样对不上就不写，并说明是哪一处。
- 收录版没过实机的不放。
- 按键变了也认得是同一处，网址不变：先比按键，再比房间和第几处，再比房间和帧数。像两处的，哪处都不认，当新的。
- `extra.json` 里的 `uploader` 是上传者，写进更新记录。
- 说明里有几个词网站另有写法，同步时自动换，比如“照搬”写成“接续官方版”，见 `scripts/next-build.ts` 的 `WORDS`。
- 新库第一次同步要有 `.local/next/official.json`：`npm run next -- history <官方仓库的本地副本>`。以后由网站自己更新。

## 写线上库

旧表只读，只写新表。账号只建一次，备份每次写之前都做：

```sh
npm run next -- account <Supabase 项目编号> <地区>    # 生成一段 SQL，贴进 Supabase 的 SQL Editor 跑一次
npm run next -- backup                                # 备份旧表和新表，在本地空库里恢复一次，逐行比
npm run next -- sync <清单文件夹> --online            # 只列出会改什么
npm run next -- sync <清单文件夹> --online --write    # 真写
```

- 账号叫 `atelier_sync`，旧表只能读，新表能写，改不了表结构。密码是随机的，只存在 `.local/next/online.json`，不显示，也不在 SQL 里。密码露出去了，加 `--new` 再跑一次 `account`，把新的 SQL 贴一遍。
- 备份在 `.local/backup/`，里面有真实用户编号，只留在自己电脑上。
- 要回到写之前：`npm run next -- restore .local/backup/<那一份> --online`，加 `--write` 才真换。只换新表，旧表不动。
- 不要这个账号了，在 SQL Editor 跑 `grant atelier_sync to current_user; drop owned by atelier_sync; drop role atelier_sync;`。网站不用它，不受影响。

## 撤下来

回退合并 `/next` 的那一个提交，页面和接口就没了，旧站不变。新表留着不碍事；真要清掉，执行 `drop schema atelier_next cascade`，旧数据在另一个 schema 里，不受影响。
