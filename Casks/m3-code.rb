cask "m3-code" do
  version "0.1.56"
  sha256 "e8888f99b0862678b6c319f0042f053a58457833f94d91bd66ce71014a083cb5"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
