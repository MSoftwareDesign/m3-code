cask "m3-code" do
  version "0.1.81"
  sha256 "6787a524a4a95ba0fdaa707dadd9c44aa0361641ef73a94db065c46ec9ca666a"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
