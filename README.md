# Arcaea旧版潜力值计算器

这里的内容已经过时，但是我懒得改，请移步在线网页查看最新内容。

感觉还是对旧版潜力值比较有概念，所以用AI搓了一个网页小工具，可以上传Arcaea成绩文件（CSV）计算旧版潜力值（b30）。

[在线使用（个人网站）](https://aopc.aozora.dpdns.org/)
[在线使用（GitHub Page）](https://aozoranisrsg.github.io/ArcaeaOldPotentialCalculator/)

## 获取成绩文件

有两种方法获取成绩文件。

本质上都是用Yurisaki机器人的功能，所以在此之前你需要完成如下操作：

1. 绑定Yurisaki机器人：在群聊里@Yurisaki发送/a bind xxxxxxxxx，将其中的xxxxxxxxx替换为你的Arcaea好友码。或者私聊发送指令也可以。
2. 声明账号所有权：对Yurisaki发送/a account claim（同样私聊也可以），随后Yurisaki会引导你完成如下操作：
    1. 切换搭档：打开游戏，把你的搭档和头像都切换为Yurisaki指定的头像（切换头像：先选择一个搭档，再点右边快速设置，点击四个格子里面顶上那个）（技能锁不锁没关系）
    2. 验证：对Yurisaki发送/a account check，等待验证。

然后可以通过以下两种方式获得成绩文件。

### Yurisaki聊天导出

对机器人发送/a export，获得一串地址，将其输入工具即可自动获取成绩并计算。
或者你也可以访问`u.yurisaki.top/你的地址`，会直接下载你的成绩文件，然后把里面的best_scores.csv导入工具即可。

### Yurisaki网站导出

打开Yurisaki网站：https://arcaea.yurisaki.top

初次打开需要登录，用户名就是你的Arcaea用户名或者你的好友码，密码对Yurisaki发送/a account otp获得（仅私聊使用，需要先声明账号所有权）

登录后网页左侧找到玩家数据，进入后等待加载完成，点击导出按钮即可。

获取的CSV文件有三项，需要用的是best_scores，文件内按单曲潜力值从高到低记录了所有分数不为0的谱面的最高成绩的详细信息。

以防有人想知道另外两个是什么：all_scores记录了所有分数不为0的谱面的所有推分记录（用Yurisaki查一次就记录一次，只有推分的会被记录），ratings记录了Yurisaki有记录的潜力值的变化（乘了10）

## 图片导出用到的字体

生成 b30 图片、以及网页端结果区（大号潜力值、新旧潜力值对照、表格数字、日文曲名）会用到三个自托管字体；页面正文的中文仍走系统字体：

| 字体 | 用途 | 授权 |
| --- | --- | --- |
| Exo（Light / Regular / Medium / SemiBold） | 潜力值、定数、排名、难度标签 | SIL Open Font License 1.1 |
| Urbanist | 单曲分数 | SIL Open Font License 1.1 |
| L2 | 日文曲名 | 两个上游（Kazesawa、Noto Sans CJK）均为 OFL 1.1，详见授权文件 |

完整授权文本见 [`fonts/LICENSES.txt`](fonts/LICENSES.txt)，网站页脚也提供了入口。

字体文件均保持原样、未做子集化或裁剪，所以以后新增曲目不需要重新处理字体；CSS 里使用的字体族名（`AOPC Exo` / `AOPC Urbanist` / `AOPC JP`）只是别名，没有修改字体文件本身。
