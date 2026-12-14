using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Reflection;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Interop;
using Dict = System.Collections.Generic.Dictionary<string,object>;
using Forms = System.Windows.Forms;

class LightSearch {
    Window win;
    readonly StreamReader input = new StreamReader(Console.OpenStandardInput(),new UTF8Encoding(false));
    readonly StreamWriter output = new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){ AutoFlush=true };
    readonly JavaScriptSerializer json = new JavaScriptSerializer{MaxJsonLength=48000000};
    readonly System.Threading.SemaphoreSlim mutex = new System.Threading.SemaphoreSlim(1);
    readonly List<Dict> history=new List<Dict>();
    readonly Dictionary<string,List<Dict>> files=new Dictionary<string,List<Dict>>();
    readonly string[] fields={"root","term","column","sheet","include","exclude"};
    readonly string[] checks={"sensitive","word","regex","hidden","ignored","gbk","exact"};
    bool table,busy,stopped;
    string lastRoot,selected;
    string sample;
    T Get<T>(string name) where T:class {return win.FindName(name) as T;}
    Button Btn(string name){return Get<Button>(name);}
    TextBox Box(string name){return Get<TextBox>(name);}
    TextBlock Label(string name){return Get<TextBlock>(name);}
    ListBox FileList {get{return Get<ListBox>("Files");}}
    ListBox Rows {get{return Get<ListBox>("Rows");}}
    void Show(string id,bool v){Get<UIElement>(id).Visibility=v?Visibility.Visible:Visibility.Collapsed;}
    void Click(string id,Action action){Btn(id).Click+=(s,e)=>action();}
    void Status(string text){Label("Status").Text=text;}
    void Notice(string text){Box("Notice").Text=text;Show("Notice",!String.IsNullOrEmpty(text));}
    static string S(Dict d,string key){return d.ContainsKey(key)?Convert.ToString(d[key]):"";}
    static object[] ArrayOf(object data){return ((System.Collections.IEnumerable)data).Cast<object>().ToArray();}
    static object[] A(Dict d,string key){return ArrayOf(d[key]);}
    static Brush Color(string s){return (Brush)new BrushConverter().ConvertFromString(s);}
    async Task<object> Call(string cmd,object args){
        await mutex.WaitAsync();
        try{
            var reply=await Task.Run(()=>{
                output.WriteLine(json.Serialize(new {cmd=cmd,args=args}));
                string line=input.ReadLine();
                if(line==null)throw new IOException("搜索进程已退出，请重新启动轻搜。");
                return (Dict)json.DeserializeObject(line);
            });
            if(reply.ContainsKey("error"))throw new Exception(S(reply,"error"));
            return reply["data"];
        } finally {mutex.Release();}
    }
    Dict Query(){
        var q=new Dict();
        foreach(string f in fields)q[f]=f=="term"?Box(f).Text:Box(f).Text.Trim();
        q["root"]=S(q,"root").Trim('"');
        foreach(string f in checks)q[f]=Get<CheckBox>(f).IsChecked==true;
        int n=1;
        if(table && (!Int32.TryParse(Box("header").Text,out n)||n<1||n>1048576))throw new Exception("请输入有效的表头行号。");
        q["header"]=n;q["table"]=table;
        return q;
    }
    void Mode(bool t){
        if(busy)return;
        table=t;
        if(!t && File.Exists(Box("root").Text))Box("root").Text=Path.GetDirectoryName(Box("root").Text);
        foreach(string id in new[]{"TextMode","Tables"}){
            bool on=(id=="Tables")==t;
            Btn(id).Background=Color(on?"#087B67":"#EFF4F4");
            Btn(id).Foreground=on?Brushes.White:Color("#456168");
        }
        Show("TablePanel",t);Show("File",t);Show("Results",false);Show("Empty",true);
        Label("Placeholder").Text=t?"输入要查找的单元格内容…":"输入要搜索的文字…";
        Label("Headline").Text=t?"按字段搜索表格":"从一个文件夹开始";
        Label("Hint").Text=t?"可选择 CSV、Excel 或整个文件夹，字段留空时搜索所有列":"在本地文件中查找文字、代码或日志";
        Btn("Choose").Content=t?"选择表格":"选择文件夹";
        Notice("");Status("就绪");Box("term").Focus();
    }
    void Browse(bool file){
        if(busy)return;
        if(file){
            var dialog=new Microsoft.Win32.OpenFileDialog{Filter="CSV 和 Excel|*.csv;*.tsv;*.xlsx;*.xls;*.xlsm;*.xlsb"};
            if(dialog.ShowDialog(win)==true)Box("root").Text=dialog.FileName;
        }else{
            using(var d=new Forms.FolderBrowserDialog{Description="选择要搜索的文件夹",ShowNewFolderButton=false}){
                if(Directory.Exists(Box("root").Text))d.SelectedPath=Box("root").Text;
                if(d.ShowDialog()==Forms.DialogResult.OK)Box("root").Text=d.SelectedPath;
            }
        }
        Box("term").Focus();
    }
    void Busy(bool state){
        busy=state;
        foreach(var name in new[]{"Options","QueryPanel","History","TextMode","Tables","term","Choose"})Get<UIElement>(name).IsEnabled=!state;
        Btn("Go").Content=state?"停止":"搜索";
        Btn("Go").Background=Color(state?"#B75536":"#087B67");
        if(state){stopped=false;Notice("");}
    }
    void Stop(){if(!busy)return;stopped=true;output.WriteLine("cancel");Status("正在停止…");}
    async Task Search(){
        if(busy){Stop();return;}
        if(String.IsNullOrWhiteSpace(Box("root").Text))Browse(table);
        if(String.IsNullOrWhiteSpace(Box("root").Text))return;
        if(Box("term").Text==""){Status("请输入搜索内容");Box("term").Focus();return;}
        Busy(true);
        try{
            var q=Query();
            lastRoot=S(q,"root");
            Status("正在搜索…");Show("Results",false);Show("Empty",true);
            Label("Headline").Text="正在搜索…";Label("Hint").Text="可按 Esc 停止";
            var watch=Stopwatch.StartNew();
            var data=(Dict)await Call("search",q);
            var report=(Dict)data["report"];
            files.Clear();
            foreach(Dict row in A(data,"rows")){
                string path=S(row,"path");
                if(!files.ContainsKey(path))files[path]=new List<Dict>();
                files[path].Add(row);
            }
            foreach(string key in files.Keys.ToArray())if(!files[key].Any(x=>(bool)x["hit"]))files.Remove(key);
            int count=files.Values.Sum(group=>group.Count(x=>(bool)x["hit"]));
            Status(String.Format("{0} 个文件  ·  {1:N0} 个匹配{2}  ·  {3:0.00} 秒",files.Count,count,table?"单元格":"行",watch.Elapsed.TotalSeconds));
            Notice((stopped?"搜索已停止。 ":"")+((bool)report["limited"]?"已达到显示上限，请缩小范围。 ":"")+((bool)report["skipped"]?"已跳过过长或编码异常的行。 ":"")+S(report,"warning"));
            Show("Results",count>0);Show("Empty",count==0);
            Label("Headline").Text=stopped?"已停止搜索":"没有找到匹配内容";Label("Hint").Text="试试其他关键词，或调整搜索范围";
            ListFiles(false);
            if(!stopped){
                string key=json.Serialize(q);
                history.RemoveAll(x=>json.Serialize(x)==key);
                history.Insert(0,q);
                if(history.Count>12)history.RemoveAt(12);
                try{await Call("history",history);}catch{Notice("本次搜索记录未保存");}
            }
        }catch(Exception e){
            Status(stopped?"已停止":"搜索失败");Label("Headline").Text=stopped?"已停止搜索":"无法完成搜索";
            Label("Hint").Text="请检查路径、关键词和筛选条件";if(!stopped)Notice(e.Message);
        } finally {Busy(false);Box("term").Focus();}
    }
    void ListFiles(bool sort){
        FileList.Items.Clear();Rows.Items.Clear();
        IEnumerable<string> keys=files.Keys;
        if(sort)keys=keys.OrderBy(k=>Path.GetFileName(k));
        foreach(var path in keys){
            int n=files[path].Count(x=>(bool)x["hit"]);
            var t=new TextBlock{Margin=new Thickness(8,7,6,7),TextTrimming=TextTrimming.CharacterEllipsis};
            t.Inlines.Add(new Bold(new Run(Path.GetFileName(path))));
            t.Inlines.Add(new Run("   "+n){Foreground=Color("#087B67")});
            t.Inlines.Add(new LineBreak());
            t.Inlines.Add(new Run(Path.GetDirectoryName(path)==""?"根目录":Path.GetDirectoryName(path)){FontSize=12,Foreground=Brushes.SlateGray});
            FileList.Items.Add(new ListBoxItem{Content=t,Tag=path,ToolTip=path});
        }
        if(FileList.Items.Count>0)FileList.SelectedIndex=0;
    }
    int page;
    void Preview(){
        var item=FileList.SelectedItem as ListBoxItem;
        if(item==null)return;
        selected=(string)item.Tag;
        Label("Path").Text=selected;Label("Path").ToolTip=selected;Rows.Items.Clear();
        var list=files[selected];
        int pages=(list.Count+199)/200;
        Show("Pager",pages>1);
        Btn("Previous").IsEnabled=page>0;Btn("Next").IsEnabled=page+1<pages;
        Label("Page").Text=(page+1)+" / "+pages;
        long prev=0;
        foreach(Dict row in list.Skip(page*200).Take(200)){
            var cell=row.ContainsKey("cell")?(Dict)row["cell"]:null;
            long n=Convert.ToInt64(row["number"]);
            var t=new TextBlock{TextWrapping=TextWrapping.Wrap,Padding=new Thickness(8,4,8,4),LineHeight=21};
            if(cell!=null){
                t.Inlines.Add(new Run((S(cell,"sheet")==""?"CSV / TSV":S(cell,"sheet"))+"    "+S(cell,"address")+"    "+S(cell,"field")){Foreground=Color("#087B67"),FontWeight=FontWeights.Bold});
                t.Inlines.Add(new LineBreak());
                t.Padding=new Thickness(8,8,8,8);
            }else{
                if(prev!=0 && n>prev+1)t.Margin=new Thickness(0,12,0,0);
                t.FontFamily=new FontFamily("Consolas, Microsoft YaHei UI");
                t.Inlines.Add(new Run(n.ToString().PadLeft(5)+"   "){Foreground=Brushes.SlateGray});
                if((bool)row["hit"])t.Background=Color("#FFFAED");
            }
            prev=n;
            int i=0;
            foreach(string p in A(row,"parts")){
                var run=new Run(p);
                if((i++%2)==1)run.Background=Color("#FFE098");
                t.Inlines.Add(run);
            }
            Rows.Items.Add(new ListBoxItem{Content=t,Tag=row,ToolTip=cell==null?"双击复制这一行":"双击查看同行字段，Ctrl+C 复制内容"});
        }
        if(Rows.Items.Count>0)Rows.ScrollIntoView(Rows.Items[0]);
    }
    string FullPath(){return File.Exists(lastRoot)?lastRoot:Path.Combine(lastRoot,selected);}
    void Copy(string s){try{Clipboard.SetText(s);Status("已复制到剪贴板");}catch{Status("剪贴板忙，请重试");}}
    void RowClick(bool details){
        var item=Rows.SelectedItem as ListBoxItem;
        if(item==null)return;
        var row=(Dict)item.Tag;
        string value=String.Concat(A(row,"parts").Cast<string>());
        if(!details || !row.ContainsKey("cell")){Copy(value);return;}
        var cell=(Dict)row["cell"];
        var box=new TextBox{Text=S(cell,"field")+"    "+value,IsReadOnly=true,TextWrapping=TextWrapping.Wrap,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Padding=new Thickness(14)};
        foreach(object entry in A(cell,"detail")){var pair=ArrayOf(entry);box.Text+="\n\n"+pair[0]+"    "+pair[1];}
        Dialog(S(cell,"sheet")+"   "+S(cell,"address")+"  ·  同行预览",box,new[]{"复制匹配值"},i=>Copy(value));
    }
    void Dialog(string title,UIElement content,string[] labels,Action<int> submit){
        var w=new Window{Owner=win,Title=title,Background=Brushes.White,WindowStartupLocation=WindowStartupLocation.CenterOwner,Width=540,Height=430,MinHeight=300,MinWidth=380,FontFamily=win.FontFamily,FontSize=14};
        var panel=new DockPanel{Margin=new Thickness(18)};
        var buttons=new StackPanel{Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right,Margin=new Thickness(0,15,0,0)};
        DockPanel.SetDock(buttons,Dock.Bottom);
        panel.Children.Add(buttons);panel.Children.Add(content);
        for(int j=0;j<labels.Length;j++){
            int k=j;
            var b=new Button{Content=labels[k],Style=(Style)win.Resources[typeof(Button)]};
            b.Click+=(s,e)=>{w.Close();submit(k);};buttons.Children.Add(b);
        }
        w.PreviewKeyDown+=(s,e)=>{if(e.Key==Key.Escape)w.Close();};
        w.Content=panel;w.ShowDialog();
    }
    async Task Pick(){
        if(busy)return;
        if(Box("root").Text=="")Browse(true);
        if(Box("root").Text=="")return;
        Busy(true);Status("正在读取表头…");
        try{
            var q=Query();q["sheet"]="";
            var info=(Dict)await Call("schema",q);
            if(stopped)return;
            Notice(S(info,"warning"));
            var panel=new DockPanel();
            var tip=new TextBlock{Text="勾选要搜索的字段，不勾选则搜索所有列。"+((bool)info["partial"]?" 已抽样读取。":""),Margin=new Thickness(0,0,0,10)};
            DockPanel.SetDock(tip,Dock.Top);panel.Children.Add(tip);
            var sheets=new ComboBox{Height=34,Margin=new Thickness(0,0,0,12)};
            sheets.Items.Add("全部工作表与 CSV");
            foreach(string name in A(info,"sheets"))sheets.Items.Add(name);
            sheets.SelectedIndex=Math.Max(0,sheets.Items.IndexOf(Box("sheet").Text));
            DockPanel.SetDock(sheets,Dock.Top);panel.Children.Add(sheets);
            var cols=new ListBox();panel.Children.Add(cols);
            var selectedNames=Box("column").Text.Split(',','，').Select(t=>t.Trim()).ToArray();
            foreach(string name in A(info,"columns"))cols.Items.Add(new CheckBox{Content=name,IsChecked=selectedNames.Contains(name),Margin=new Thickness(7,5,0,5),FontSize=14});
            Dialog("选择字段  ·  "+S(info,"files")+" 个文件",panel,new[]{"全部字段","应用选择"},i=>{
                Box("column").Text=i==0?"":String.Join(", ",cols.Items.Cast<CheckBox>().Where(c=>c.IsChecked==true).Select(c=>c.Content.ToString()));
                Box("sheet").Text=sheets.SelectedIndex==0?"":sheets.Text;
            });
        }catch(Exception e){Notice(e.Message);}finally{Busy(false);Status("就绪");Box("term").Focus();}
    }
    void Restore(Dict q,bool term){
        Mode(S(q,"table")=="True");
        foreach(string f in fields)if(term||f!="term")Box(f).Text=S(q,f);
        foreach(string f in checks)Get<CheckBox>(f).IsChecked=S(q,f)=="True";
        Box("header").Text=q.ContainsKey("header")?S(q,"header"):"1";
        Show("Filters",Box("include").Text!=""||Box("exclude").Text!=""||checks.Skip(3).Take(3).Any(f=>Get<CheckBox>(f).IsChecked==true));
        Box("term").SelectAll();
    }
    async void History(){
        if(history.Count==0){Status("还没有历史记录");return;}
        var list=new ListBox();
        foreach(var h in history)list.Items.Add(new ListBoxItem{Content=(S(h,"table")=="True"?"表格":"文本")+"   "+S(h,"term")+"\n"+S(h,"root"),Padding=new Thickness(9)});
        list.SelectedIndex=0;bool clear=false;
        Dialog("历史记录",list,new[]{"清空记录","恢复条件"},i=>{if(i==0)clear=true;else if(list.SelectedIndex>=0)Restore(history[list.SelectedIndex],true);});
        if(clear){history.Clear();await Call("history",history);Status("历史记录已清空");}
    }
    async void Ready(object sender,EventArgs e){
        win.ContentRendered-=Ready;
        try{
            var items=ArrayOf(await Call("recent",null));
            history.AddRange(items.Cast<Dict>());
            if(history.Count>0 && !busy && Box("root").Text=="")Restore(history[0],false);
            if(sample!=null){
                Mode(true);Box("root").Text=sample;Box("column").Text="城市";Box("term").Text="杭州";Get<CheckBox>("exact").IsChecked=true;
                await Search();
                bool ok=files.Count==2 && files.Values.Sum(x=>x.Count)==2 && Rows.Items.Count==1;
                Box("sheet").Text="订单";await Search();
                ok &= files.Count==1 && selected=="订单.xlsx" && Rows.Items.Count==1;
                Mode(false);Box("term").Text="error";await Search();
                await Call("testdone",ok && files.Count==3?"ok":"failed "+Box("Notice").Text+" "+Label("Status").Text);
                win.Close();
            }
        }catch(Exception ex){Notice(ex.Message);if(sample!=null){Console.Error.WriteLine(ex);win.Close();}}
    }
    void Init(string[] args){
        sample=args.FirstOrDefault();
        var assembly=Assembly.GetExecutingAssembly();
        win=(Window)XamlReader.Load(assembly.GetManifestResourceStream("UI"));
        var icon=BitmapFrame.Create(assembly.GetManifestResourceStream("Logo"));
        win.Icon=icon;
        Get<Image>("Logo").Source=Get<Image>("Art").Source=icon;
        win.ContentRendered+=Ready;
        Click("Tables",()=>Mode(true));Click("TextMode",()=>Mode(false));Click("File",()=>Browse(true));Click("Browse",()=>Browse(false));Click("Choose",()=>Browse(table));
        Click("Filter",()=>Show("Filters",!Get<StackPanel>("Filters").IsVisible));
        Click("Reset",()=>{Box("include").Clear();Box("exclude").Clear();foreach(var f in checks.Skip(3).Take(3))Get<CheckBox>(f).IsChecked=false;});
        Click("Pick",async()=>await Pick());Click("Go",async()=>await Search());
        Click("History",History);Click("Sort",()=>ListFiles(true));Click("Copy",()=>Copy(FullPath()));
        Click("Previous",()=>{page--;Preview();});Click("Next",()=>{page++;Preview();});
        Click("Reveal",()=>{string file=FullPath();if(File.Exists(file))Process.Start("explorer.exe","/select,\""+file+"\"");else Status("文件已移动或删除");});
        Click("Help",()=>MessageBox.Show(win,"文本搜索\n选择文件夹并输入关键词，按回车搜索。结果显示前后两行，双击复制。筛选支持 *.txt, *.md，可排除 node_modules, *.log。\n\n表格搜索\n选择表格或文件夹，设置表头行，再点击「选择字段」。字段留空时搜索所有列，也可以输入用逗号分隔的多个列名。整格匹配适合查编号。双击查看同行其他字段，Ctrl+C 复制单元格。\n\n搜索只在本机执行。最多显示 5000 个匹配行或单元格。记录可在历史记录中清空。","轻搜  ·  使用帮助"));
        FileList.SelectionChanged+=(s,e)=>{page=0;Preview();};
        Rows.MouseDoubleClick+=(s,e)=>RowClick(true);
        Box("term").TextChanged+=(s,e)=>Show("Placeholder",Box("term").Text.Length==0);
        win.PreviewKeyDown+=(s,e)=>{
            if(e.Key==Key.Escape)Stop();
            if(Keyboard.Modifiers!=ModifierKeys.Control)return;
            if(e.Key==Key.F){Box("term").Focus();Box("term").SelectAll();e.Handled=true;}
            if(e.Key==Key.O){Browse(table);e.Handled=true;}
            if(e.Key==Key.C && Rows.IsKeyboardFocusWithin){RowClick(false);e.Handled=true;}
        };
        win.PreviewDragOver+=(s,e)=>{e.Effects=DragDropEffects.Copy;e.Handled=true;};
        win.PreviewDrop+=(s,e)=>{
            if(busy||!e.Data.GetDataPresent(DataFormats.FileDrop))return;
            string path=((string[])e.Data.GetData(DataFormats.FileDrop))[0];
            if(File.Exists(path))Mode(true);
            Box("root").Text=path;e.Handled=true;
        };
        Mode(false);
        new Application().Run(win);
    }
    [STAThread] static void Main(string[] args){
        RenderOptions.ProcessRenderMode=RenderMode.SoftwareOnly;
        try{new LightSearch().Init(args);}catch(Exception e){Console.Error.WriteLine(e);if(args.Length==0)MessageBox.Show(e.Message,"轻搜");Environment.ExitCode=1;}
    }
}
