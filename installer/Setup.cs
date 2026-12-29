using System;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Reflection;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Windows.Input;

[assembly: AssemblyTitle("Установка Snap")]
[assembly: AssemblyVersion("0.13.0.0")]
class Setup {
  static Stream Resource(string name){return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);}
  static string Destination(string path) {
    var p=path.Trim().TrimEnd('\\');
    if(!System.Text.RegularExpressions.Regex.IsMatch(p,@"^[A-Za-z]:\\") || p.IndexOfAny(Path.GetInvalidPathChars())>=0 || p.Contains("\"") || p.Substring(2).Contains(":"))
      throw new Exception("Выбери папку на локальном диске.");
    p=Path.GetFullPath(p);
    if(p==Path.GetPathRoot(p))throw new Exception("Выбери отдельную папку для Snap.");
    if(!string.Equals(Path.GetFileName(p),"Snap",StringComparison.OrdinalIgnoreCase))p=Path.Combine(p,"Snap");
    if(Directory.Exists(p) && Directory.GetFileSystemEntries(p).Length>0 && !File.Exists(Path.Combine(p,"snap..exe")) && !File.Exists(Path.Combine(p,"SnapMusic.exe")) && !File.Exists(Path.Combine(p,"Snap.exe")))
      throw new Exception("Папка занята. Выбери другую папку.");
    return p;
  }
  static int InstallPackage(string path,bool shortcut,bool menu) {
    var temp=Path.Combine(Path.GetTempPath(),"SnapSetup-"+Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(temp);
    var file=Path.Combine(temp,"Snap.msi");
    try {
      using(var input=Resource("Snap.msi"))
      using(var output=File.Open(file,FileMode.CreateNew,FileAccess.Write,FileShare.None))input.CopyTo(output);
      var start=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"msiexec.exe"),
        "/i \""+file+"\" /qn /norestart INSTALLFOLDER=\""+path+"\" DESKTOPLINK="+(shortcut?"1":"0")+" MENULINK="+(menu?"1":"0"));
      start.UseShellExecute=true;
      start.Verb="runas";
      using(var p=Process.Start(start)){p.WaitForExit();return p.ExitCode;}
    }finally{
      if(File.Exists(file))File.Delete(file);
      Directory.Delete(temp,false);
    }
  }
  [STAThread] static int Main(string[] args) {
    Window win;
    using(var input=Resource("Wizard.xaml"))win=(Window)XamlReader.Load(input);
    using(var icon=Resource("Snap.ico")){
      var frames=new System.Windows.Media.Imaging.IconBitmapDecoder(icon,System.Windows.Media.Imaging.BitmapCreateOptions.PreservePixelFormat,System.Windows.Media.Imaging.BitmapCacheOption.OnLoad).Frames;
      win.Icon=frames[2];
      ((Image)win.FindName("Brand")).Source=frames[4];
    }
    var menu=(CheckBox)win.FindName("MenuLink");
    var launch=(CheckBox)win.FindName("Launch");
    var field=(TextBox)win.FindName("Folder");
    var browse=(Button)win.FindName("Browse");
    var install=(Button)win.FindName("Install");
    var close=(Button)win.FindName("CloseWindow");
    var status=(TextBlock)win.FindName("Status");
    var link=(CheckBox)win.FindName("Shortcut");
    var bar=(ProgressBar)win.FindName("Progress");
    field.Text=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),"Snap");
    win.ContentRendered+=(s,e)=>{field.Focus();field.SelectAll();};
    if(args.Length==1 && args[0]=="--check"){
      win.Opacity=0;win.ShowInTaskbar=false;win.ShowActivated=false;win.Show();win.UpdateLayout();
      using(var stream=Resource("Snap.msi"))
        return stream.Length<=100000 ? 2 : link.IsChecked!=true ? 3 : field.Text!=Destination(field.Text) ? 4 : install.ActualWidth<=0 ? 5 : 0;
    }
    bool busy=false,done=false;
    win.Closing+=(s,e)=>e.Cancel=busy;
    close.Click+=(s,e)=>win.Close();
    browse.Click+=(s,e)=>{
      using(var d=new System.Windows.Forms.FolderBrowserDialog()){
        d.Description="Выбери папку для установки Snap";d.SelectedPath=field.Text;
        if(d.ShowDialog()==System.Windows.Forms.DialogResult.OK)try{field.Text=Destination(d.SelectedPath);}catch(Exception err){status.Text=err.Message;}
      }
    };
    install.Click+=async(s,e)=>{
      if(done){
        if(launch.IsChecked==true)try{Process.Start(new ProcessStartInfo(Path.Combine(field.Text,"snap..exe")){WorkingDirectory=field.Text,UseShellExecute=false});}
        catch(Exception err){MessageBox.Show(err.Message,"Snap");}
        win.Close();return;
      }
      try{
        string path=field.Text=Destination(field.Text);
        bool shortcut=link.IsChecked==true,startMenu=menu.IsChecked==true;
        menu.IsEnabled=false;
        busy=true;
        field.IsEnabled=browse.IsEnabled=link.IsEnabled=close.IsEnabled=install.IsEnabled=false;
        bar.Visibility=Visibility.Visible;install.Content="Установка…";
        status.Text="";
        var code=await Task.Run(()=>InstallPackage(path,shortcut,startMenu));
        done=code==0 || code==3010;
        if(!done)throw new Exception("Ошибка Windows "+code+". Закрой Snap и проверь доступ к папке.");
        ((TextBlock)win.FindName("Heading")).Text="Установка завершена";
        ((TextBlock)win.FindName("Hint")).Text="Программа Snap готова к работе.";
        ((TextBlock)win.FindName("PathLabel")).Text=path;
        ((StackPanel)win.FindName("Options")).Visibility=Visibility.Collapsed;
        ((StackPanel)win.FindName("Completed")).Visibility=Visibility.Visible;
        if(code==3010){launch.IsEnabled=false;launch.IsChecked=false;}
        status.Text=code==3010?"Перезагрузи компьютер для завершения установки.":"";
      }catch(Exception err){status.Text=err.Message;}
      finally{
        busy=false;bar.Visibility=Visibility.Hidden;close.IsEnabled=menu.IsEnabled=!done;install.IsEnabled=true;
        field.IsEnabled=browse.IsEnabled=link.IsEnabled=!done;
        install.Content=done?"Готово":"Далее >";
      }
    };
    win.ShowDialog();return 0;
  }
}