cask "m3-code" do
  version "0.1.52"
  sha256 "ce38df0f3e7511a2249a00097ee3e6d4281500d11abc79253db023fdd9062d8e"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
